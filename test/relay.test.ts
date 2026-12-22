import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mock, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { BACKGROUND_CONTEXT, withAbortSignal, type Context } from "@earendil-works/pi-roam/v1";
import * as server from "@earendil-works/pi-roam/v1/server";

class Socket extends EventEmitter {
	static OPEN = 1;
	static created = new EventEmitter();
	readyState = Socket.OPEN;
	isPaused = false;
	sent: Buffer[] = [];
	terminated = false;
	constructor() {
		super();
		Socket.created.emit("socket", this);
	}
	send(frame: Buffer) {
		this.sent.push(frame);
	}
	pause() {
		this.isPaused = true;
	}
	resume() {
		this.isPaused = false;
		this.emit("resume");
	}
	close() {
		this.readyState = 3;
		this.emit("close");
	}
	terminate() {
		this.terminated = true;
		this.close();
	}
	stdout(bytes: Buffer) {
		this.emit("message", Buffer.concat([Buffer.from([1]), bytes]), true);
	}
}

const exports = { ...server, WebSocket: Socket };
mock.module("@earendil-works/pi-roam/v1/server", { cache: true, exports } as Parameters<typeof mock.module>[1]);
const { openGuest } = await import("../transport.ts");
const { serveChannels } = await import("../channels.ts");
const grant = { name: "demo", token: "test", id: "test", expires: Date.now() + 60000 };
const nextSocket = async (): Promise<Socket> => (await once(Socket.created, "socket"))[0];

test("SDK close sends one EOF and waits for exit even though it aborts first", async () => {
	const created = nextSocket();
	const connection = new server.Connection({
		transport: (nonce, events, signal) => openGuest(grant, nonce, events, signal),
	});
	const info = assert.rejects(connection.info());
	const socket = await created;
	socket.stdout(Buffer.from("R"));
	await setImmediate();
	let done = false;
	const closing = connection.close().then(() => {
		done = true;
	});
	await setImmediate();
	assert.equal(done, false);
	assert.deepEqual(
		socket.sent.filter((frame) => frame[0] === 4),
		[Buffer.from([4])],
	);
	socket.emit("message", Buffer.from([3, 0]), true);
	await Promise.all([closing, info]);
	assert.equal(socket.terminated, false);
});

// Capture the native open hook and the worker-facing read without starting a Roam server.
function channel(get: (ctx: Context) => Promise<typeof grant>) {
	let open!: (ctx: Context) => Promise<server.Transport>;
	let read!: () => Promise<Uint8Array>;
	const host = {
		serve(_: unknown, factory: Function) {
			({ read } = factory({ machine: "demo", nonce: "test" }, null, null, {
				open(fn: typeof open) {
					open = fn;
				},
			}));
		},
	};
	serveChannels(host as unknown as Parameters<typeof serveChannels>[0], () => (_, ctx) => get(ctx));
	return { open, read };
}

test("abandonment cancels lookup and in-flight startup before the ready marker", async () => {
	const controller = new AbortController();
	const ctx = withAbortSignal(controller.signal, BACKGROUND_CONTEXT);
	const relay = channel(async (context) => {
		assert.equal(context, ctx);
		return grant;
	});
	const created = nextSocket();
	const opening = relay.open(ctx);
	const socket = await created;
	controller.abort();
	await assert.rejects(opening);
	assert.equal(socket.terminated, true);
	const lookup = mock.fn(async () => grant);
	await assert.rejects(channel(lookup).open(ctx), { name: "AbortError" });
	assert.equal(lookup.mock.callCount(), 0);
});

test("closing a paused connection resumes reads and bounds the wait for exit", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const created = nextSocket();
	const opening = channel(async () => grant).open(BACKGROUND_CONTEXT);
	const socket = await created;
	socket.stdout(Buffer.from("R"));
	const transport = await opening;
	socket.stdout(Buffer.alloc(1024 * 1024));
	assert.equal(socket.isPaused, true);
	const closing = transport.close();
	assert.equal(socket.isPaused, false);
	assert.equal(socket.terminated, false);
	t.mock.timers.tick(2000);
	await closing;
	assert.equal(socket.terminated, true);
});

test("a slow worker receives a 40 MiB burst in order without disconnecting", async () => {
	const relay = channel(async () => grant);
	const created = nextSocket();
	const opening = relay.open(BACKGROUND_CONTEXT);
	const socket = await created;
	socket.stdout(Buffer.from("R"));
	const transport = await opening;
	for (let i = 0; i < 40; i++) {
		const bytes = Buffer.alloc(1024 * 1024, i);
		socket.stdout(bytes);
		assert.equal(socket.isPaused, true);
		const resumed = once(socket, "resume");
		assert.ok(bytes.equals(await relay.read()));
		await resumed;
	}
	const closing = transport.close();
	socket.close();
	await closing;
	assert.equal(socket.terminated, false);
});

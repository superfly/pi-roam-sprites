import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { piEnvDaemons, WebSocket, type TransportEvents, type Transport } from "@earendil-works/pi-roam/v1/server";

const origin = "https://api.sprites.dev/v1";
const headers = (token: string) => ({ Authorization: `Bearer ${token}`, "Sprites-Api-Version": "2026-12-01" });

function request(path: string, token: string, body?: object) {
	if (!/^[!-~]+$/.test(token)) throw new Error("Invalid Sprites token");
	return fetch(origin + path, {
		headers: { ...headers(token), "Content-Type": "application/json" },
		redirect: "error",
		signal: AbortSignal.timeout(body && path !== "/tokens/attenuate" ? 120000 : 15000),
		...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
	});
}

async function api(path: string, token: string, body?: object) {
	const response = await request(path, token, body);
	if (!response.ok) throw new Error(`Sprites refused the request (${response.status})`);
	return response.json();
}

export async function createSprite(name: string, token: string): Promise<{ id: string } | { problem: string }> {
	if (name.includes("--")) return { problem: "Choose a name without consecutive hyphens." };
	// Never retry a create or turn a conflict into access to an existing guest.
	const response = await request("/sprites", token, { name });
	switch (response.status) {
		case 201: {
			const guest = await response.json();
			if (guest.name === name && typeof guest.id === "string" && guest.id) return { id: guest.id };
			break;
		}
		case 409:
			return { problem: "That name is in use or being deleted. Choose another name or attach an existing Sprite." };
		case 401:
		case 403:
			return { problem: "Creation denied. Check your token’s create permission and allowed name prefix." };
		case 400:
			return { problem: "Sprites rejected that name. Choose another name." };
		case 402:
		case 429:
			return { problem: "Check your organization’s billing and Sprite limits before trying again." };
	}
	throw new Error("Sprite creation outcome unknown");
}

export type Grant = { name: string; id: string; token: string; expires: number };

export async function restrict(
	name: string,
	token: string,
	action: "exec" | "checkpoint" | "restore" | "fork" = "exec",
): Promise<Grant> {
	// Restore also replaces service definitions and automations. Sprites checks both permissions.
	const actions = action === "restore" ? ["automations", "read", "restore", "services"] : ["read", action].sort();
	const ttl = action === "exec" ? 604800 : 300;
	// The versioned endpoint resolves a name to the immutable UUID in the returned caveat.
	const { token: scoped } = await api("/tokens/attenuate", token, {
		sprites: { [name]: actions, ...(action === "fork" ? { "*": ["create"] } : {}) },
		ttl,
	});
	if (typeof scoped !== "string") throw new Error("Missing scoped token");
	const [guest, policy] = await Promise.all([
		api(`/sprites/${encodeURIComponent(name)}`, scoped),
		api("/tokens/self", scoped),
	]);
	const expires = Date.parse(policy.expires_at);
	const pinned = policy.caveats?.some((c: { type: string; body: { sprites: Record<string, string[]> } }) => {
		if (c.type !== "Sprites") return false;
		const rules = c.body.sprites;
		return (
			(action === "fork"
				? Object.keys(rules).length === 2 && rules["*"]?.join(",") === "create"
				: Object.keys(rules).length === 1) &&
			Object.hasOwn(rules, guest.id) &&
			rules[guest.id]?.slice().sort().join(",") === actions.join(",")
		);
	});
	if (
		!pinned ||
		guest.name !== name ||
		typeof guest.id !== "string" ||
		!guest.id ||
		!(expires > Date.now()) ||
		expires > Date.now() + ttl * 1000 ||
		policy.max_child_ttl !== 0
	)
		throw new Error("Cannot verify the Sprite grant");
	return { name, id: guest.id, token: scoped, expires };
}

export async function checkpoints(grant: Grant) {
	const rows: { id: string; comment?: string | null; create_time: string | null }[] = await api(
		`/sprites/${encodeURIComponent(grant.name)}/checkpoints`,
		grant.token,
	);
	return rows
		.map((row) => ({ id: row.id, comment: row.comment ?? "", created: row.create_time ?? "" }))
		.sort((a, b) => b.created.localeCompare(a.created));
}

export async function forkSprite(grant: Grant, id: string, name: string, readToken: string) {
	if (name === grant.name || name.includes("--")) throw new Error("Choose a different Sprite name");
	const response = await request(`/sprites/${encodeURIComponent(grant.name)}/fork`, grant.token, {
		id,
		new_sprite_name: name,
	});
	if (!response.ok) throw new Error("Sprites refused the fork");
	const lines = (await response.text())
		.trim()
		.split("\n")
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line));
	const event = lines.at(-1);
	if (
		lines.some((line) => line.type === "error" || line.error) ||
		event?.type !== "fork" ||
		(event.sprite_name ?? event.sprite?.name) !== name ||
		(event.sprite?.name != null && event.sprite.name !== name)
	)
		throw new Error("Fork identity not confirmed");
	// Some deployments omit the UUID. Only correlate those forks by volume AND provenance.
	const child = await api(`/sprites/${encodeURIComponent(name)}`, readToken);
	const volume = event.rootfs_volume_id;
	const origin = child.fork_origin;
	const sameVolume = typeof volume === "string" && volume.length > 0 && child.rootfs_volume_id === volume;
	const sameOrigin = origin?.checkpoint_id === id && origin.source_compute_ref?.split("/").at(-1) === grant.name;
	if (
		child.name !== name ||
		typeof child.id !== "string" ||
		!child.id ||
		child.id === grant.id ||
		(volume != null && child.rootfs_volume_id != null && !sameVolume) ||
		(origin != null && !sameOrigin) ||
		(event.sprite?.id != null ? event.sprite.id !== child.id : !sameVolume || !sameOrigin)
	)
		throw new Error("Fork identity not confirmed");
	return child.id as string;
}

export async function snapshotOperation(
	grant: Grant,
	operation: "checkpoint" | "restore",
	body: { id: string } | { comment: string },
) {
	const response = await request(`/sprites/${encodeURIComponent(grant.name)}/${operation}`, grant.token, body);
	if (!response.ok) throw new Error("Sprites refused the operation");
	// Sprites may report failure inside a successful HTTP response.
	let result = "";
	for (const line of (await response.text()).split("\n")) {
		if (!line.trim()) continue;
		const event = JSON.parse(line);
		if (event.type === "error" || event.error) throw new Error("Sprite operation failed");
		if (operation === "restore" && event.type === "restore") result = "restored";
		if (operation === "checkpoint" && event.type === "info") {
			const match = /^\s*ID:\s*([a-zA-Z0-9_.:-]+)\s*$/.exec(event.data);
			if (match) result = match[1]!;
		}
	}
	if (!result) throw new Error("Sprite operation did not confirm completion");
	return result;
}

// Reserve one stdout byte before pi-env takes over the stream. N requests an upload; R starts the protocol.
const install = `
test "$(uname -sm)" = 'Linux x86_64'
umask 077
dir="$HOME/.cache/pi-roam"
mkdir -p "$dir"
bin="$dir/pi-env-$1"
matches() { test "$(sha256sum < "$1" | cut -d ' ' -f 1)" = "$2"; }
if ! { test -f "$bin" && test -x "$bin" && matches "$bin" "$1"; }; then
    tmp=$(mktemp "$dir/.install.XXXXXXXX")
    trap 'rm -f "$tmp"' EXIT
    printf N
    head -c "$2" > "$tmp"
    matches "$tmp" "$1"
    chmod 700 "$tmp"
    mv -Tf "$tmp" "$bin"
    trap - EXIT
fi
printf R
exec "$bin" serve --token "$3"`;

async function daemon() {
	const path = piEnvDaemons().for({ platform: "linux", arch: "x64" });
	if (!path) throw new Error("This Roam installation lacks pi-env for Linux x64");
	const bytes = await readFile(path);
	return { bytes, hash: createHash("sha256").update(bytes).digest("hex") };
}

let bundled: Awaited<ReturnType<typeof daemon>> | undefined;

export async function openGuest(
	grant: Grant,
	nonce: string,
	events: Omit<TransportEvents, "data"> & { data(bytes: Uint8Array, socket: WebSocket): void },
	signal?: AbortSignal,
): Promise<Transport> {
	signal?.throwIfAborted();
	const { bytes, hash } = (bundled ??= await daemon());
	signal?.throwIfAborted();
	if (grant.expires <= Date.now()) throw new Error("Sprite access expired");
	const url = new URL(`wss://api.sprites.dev/v1/sprites/${encodeURIComponent(grant.name)}/exec?stdin=true`);
	for (const arg of ["sh", "-ec", install, "pi-env", hash, String(bytes.length), nonce])
		url.searchParams.append("cmd", arg);
	const ws = new WebSocket(url, {
		headers: headers(grant.token),
		followRedirects: false,
		handshakeTimeout: 15000,
		perMessageDeflate: false,
	});
	const stop = () => ws.terminate();
	const ready = Promise.withResolvers<void>();
	const closed = Promise.withResolvers<void>();
	let phase: "starting" | "uploading" | "running" = "starting";
	let closing = false;
	let deadline: ReturnType<typeof setTimeout> | undefined;
	// Connection.close aborts its signal before it calls the transport's close method.
	function close() {
		if (closing) return closed.promise;
		closing = true;
		if (phase === "running" && ws.readyState === WebSocket.OPEN) {
			deadline = setTimeout(stop, 2000);
			ws.resume();
			ws.send(Buffer.from([4]));
		} else stop();
		return closed.promise;
	}
	const startup = setTimeout(stop, 60000);
	signal?.addEventListener("abort", close, { once: true });
	const expiry = setTimeout(stop, grant.expires - Date.now());
	ws.on("close", () => {
		closing = true;
		clearTimeout(deadline);
		clearTimeout(startup);
		ready.reject(new Error("Could not start pi-env on the Sprite"));
		clearTimeout(expiry);
		signal?.removeEventListener("abort", close);
		closed.resolve();
		events.end("Sprite disconnected");
	});
	ws.on("message", (frame: Buffer, binary: boolean) => {
		if (!binary) return;
		if (frame[0] === 3) return ws.close();
		if (closing || frame[0] !== 1 || frame.length < 2) return;
		if (phase === "running") return events.data(frame.subarray(1), ws);
		if (phase === "starting" && frame[1] === 78) {
			phase = "uploading";
			return write(bytes);
		}
		if (frame[1] !== 82) return stop();
		phase = "running";
		clearTimeout(startup);
		ready.resolve();
		if (frame.length > 2) events.data(frame.subarray(2), ws);
	});
	ws.on("error", () => ready.reject(new Error("Sprite exec refused or unreachable")));
	await ready.promise;
	function write(data: Uint8Array) {
		if (closing) return;
		for (let at = 0; at < data.length; at += 262144) {
			if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 32 * 1024 * 1024) return stop();
			ws.send(Buffer.concat([Buffer.from([0]), data.subarray(at, at + 262144)]));
		}
	}
	return { write, close };
}

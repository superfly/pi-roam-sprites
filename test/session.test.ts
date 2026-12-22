import assert from "node:assert/strict";
import { copyFile, glob, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Checkpoints, Credentials, Draft, Sprite, Channel } from "../contract.ts";

test("a session resolves the Sprite's worker environment", async (t) => {
	// Roam rejects nested plugins. Keep the test plugin separate from the SDK's built-ins in node_modules.
	const root = await mkdtemp(join(tmpdir(), "roam-sprites-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const source = new URL("../", import.meta.url);
	for await (const file of glob(["*.ts", "*.tsx", "plugin.json", "package.json"], { cwd: source })) {
		await copyFile(new URL(file, source), join(root, file));
	}
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const user = await owner(server, ctx);
		const principal = { kind: "person", person: user.person, name: user.name } as const;
		const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
		const name = process.env.ROAM_SPRITE!;
		const response = await fetch("https://api.sprites.dev/v1/tokens/attenuate", {
			method: "POST",
			redirect: "error",
			headers: {
				Authorization: `Bearer ${process.env.SPRITE_TOKEN}`,
				"Sprites-Api-Version": "2026-12-01",
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ sprites: { [name]: ["read", "exec"] }, ttl: 120 }),
		});
		assert.ok(response.ok);
		const { token } = await response.json();
		const verified = await server.host.root(
			async (c) => (await c.get(Draft, { workspace })).verify({ name, token }, c),
			ctx,
			{ principal },
		);
		assert.deepEqual(Object.keys(verified).sort(), ["handle", "id"]);
		const make = () =>
			server.host.root(
				async (c) =>
					(
						await makeThing(
							await c.get(Things, {}),
							Sprite,
							{
								workspace,
								name: "My Sprite",
								input: { handle: verified.handle },
								by: { kind: "person", person: user.person },
							},
							c,
						)
					).thing,
				ctx,
			);
		const machine = await make();
		await assert.rejects(make());
		const details = () =>
			server.host.root(async (c) => (await c.get(Credentials, { machine })).details(c), ctx, { principal });
		const renew = (token: string) =>
			server.host.root(async (c) => (await c.get(Credentials, { machine })).renew({ token }, c), ctx, { principal });
		const before = await details();
		assert.deepEqual(Object.keys(before).sort(), ["expires", "id", "name"]);
		assert.equal(before.id, verified.id);
		await assert.rejects(renew("invalid"));
		assert.deepEqual(await details(), before);
		const after = await renew(process.env.SPRITE_TOKEN!);
		assert.ok(Date.parse(after.expires) > Date.parse(before.expires));
		assert.equal(after.id, verified.id);
		await assert.rejects(renew(token));
		assert.deepEqual(await details(), after);
		await assert.rejects(
			server.host.root(async (c) => c.get(Channel, { workspace, machine, nonce: "a".repeat(32) }), ctx, { principal }),
		);
		const location = { machine, folder: ids.folder("/tmp") };
		const session = await testHarness(server, { plugins: [root, builtInPlugin("environments")], location }, ctx);
		try {
			await assert.rejects(session.host.root(async (c) => c.get(Draft, { workspace }), ctx));
			await assert.rejects(session.host.root(async (c) => c.get(Credentials, { machine }), ctx));
			await assert.rejects(session.host.root(async (c) => c.get(Checkpoints, { machine }), ctx));
			await assert.rejects(
				session.host.root(
					async (c) =>
						c.get(Channel, {
							workspace: session.workspace,
							machine: ids.thing("not-mine", Sprite),
							nonce: "b".repeat(32),
						}),
					ctx,
				),
			);
			await session.held(machine, (held) => held.granted.has("work"), within("Work", ctx));
			const env = await (await session.harness(ctx)).env(location, ctx);
			assert.ok(env);
			let output = "";
			const result = await env.exec(
				'hostname; pwd; test -z "$SPRITE_TOKEN"',
				{
					onOutput: (text) => {
						output += text;
					},
				},
				ctx,
			);
			assert.ok(result.ok && result.value.exitCode === 0);
			assert.equal(output.trim(), `${process.env.ROAM_SPRITE}\n/tmp`);
			const store = await thingsStore(server.host, ctx);
			await store.setSwitch(
				{ workspace: session.workspace, item: { kind: "thing", thing: machine }, shown: false },
				ctx,
			);
			for (const place of [session.workspace, workspace]) {
				await assert.rejects(
					session.host.root(async (c) => c.get(Channel, { workspace: place, machine, nonce: "c".repeat(32) }), ctx),
				);
			}
			const denied = await env.exec("hostname", {}, ctx);
			assert.equal(denied.ok, false, "a cached environment cannot outlive Work");
			await store.remove({ workspace, thing: machine }, ctx);
		} finally {
			await session.close(ctx);
		}
	} finally {
		await server.close(ctx);
	}
});

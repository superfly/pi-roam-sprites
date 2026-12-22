import assert from "node:assert/strict";
import { test } from "node:test";
import { forkSprite, snapshotOperation } from "../transport.ts";

const grant = { name: "demo", id: "example", token: "test", expires: Date.now() + 60000 };

test("a fork UUID must match the lookup even without volume or origin metadata", async (t) => {
	const child = { name: "copy", id: "child" };
	let sprite: { name: string; id?: string } = child;
	t.mock.method(globalThis, "fetch", async (url: string) =>
		url.endsWith("/fork") ? Response.json({ type: "fork", sprite_name: "copy", sprite }) : Response.json(child),
	);
	assert.equal(await forkSprite(grant, "v1", "copy", "read"), child.id);
	for (sprite of [{ name: "copy", id: "other" }, { name: "copy" }, { name: "wrong", id: child.id }]) {
		await assert.rejects(forkSprite(grant, "v1", "copy", "read"), /identity/);
	}
});

test("fork uses the chosen checkpoint and requires a distinct, confirmed child", async (t) => {
	const stream = JSON.stringify({
		type: "fork",
		sprite_name: "copy",
		rootfs_volume_id: "volume",
		sprite: { name: "copy" },
	});
	const child = {
		name: "copy",
		id: "child",
		rootfs_volume_id: "volume",
		fork_origin: { checkpoint_id: "v1", source_compute_ref: "default/demo" },
	};
	let actual = child;
	const request = t.mock.method(globalThis, "fetch", async (url: string, options: { body: string }) => {
		if (url.endsWith("/sprites/copy")) return Response.json(actual);
		assert.match(String(url), /\/sprites\/demo\/fork$/);
		assert.deepEqual(JSON.parse(options.body), { id: "v1", new_sprite_name: "copy" });
		return new Response(stream);
	});
	assert.equal(await forkSprite(grant, "v1", "copy", "read"), "child");
	for (const mismatch of [
		{ id: grant.id },
		{ name: "wrong" },
		{ rootfs_volume_id: "replacement" },
		{ fork_origin: { ...child.fork_origin, checkpoint_id: "v2" } },
	]) {
		actual = { ...child, ...mismatch };
		await assert.rejects(forkSprite(grant, "v1", "copy", "read"), /identity/);
	}
	await assert.rejects(forkSprite(grant, "v1", grant.name, "read"));
	assert.equal(request.mock.callCount(), 10);
});

test("checkpoint progress returns the assigned ID and rejects a late stream error", async (t) => {
	const info = '{"type":"info","data":"  ID: v17"}\n';
	let stream = info + '{"type":"complete","data":"checkpoint created"}\n';
	t.mock.method(globalThis, "fetch", async () => new Response(stream));
	assert.equal(await snapshotOperation(grant, "checkpoint", { comment: "before" }), "v17");
	stream = info + '{"type":"error","error":"upload failed"}\n';
	await assert.rejects(snapshotOperation(grant, "checkpoint", { comment: "before" }));
});

test("a truncated restore is not success and is not retried", async (t) => {
	const request = t.mock.method(globalThis, "fetch", async () => new Response('{"type":"info","data":"restarting"}\n'));
	await assert.rejects(snapshotOperation(grant, "restore", { id: "v17" }), /did not confirm/);
	assert.equal(request.mock.callCount(), 1);
});

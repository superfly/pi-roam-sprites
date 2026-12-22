import assert from "node:assert/strict";
import { test } from "node:test";
import { createSprite } from "../transport.ts";

test("a name conflict never selects the existing Sprite", async (t) => {
	const request = t.mock.method(globalThis, "fetch", async () =>
		Response.json({ name: "demo", id: "existing" }, { status: 409 }),
	);
	const result = await createSprite("demo", "test");
	assert.ok("problem" in result && result.problem.includes("in use"));
	assert.equal(request.mock.callCount(), 1);
});

test("an ambiguous creation is never retried or accepted as a new machine", async (t) => {
	const request = t.mock.method(globalThis, "fetch", async () =>
		Response.json({ name: "different", id: "existing" }, { status: 201 }),
	);
	await assert.rejects(createSprite("demo", "test"), /outcome unknown/);
	assert.equal(request.mock.callCount(), 1);
});

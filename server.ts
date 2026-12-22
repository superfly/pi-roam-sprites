import { randomBytes } from "node:crypto";
import {
	BACKGROUND_CONTEXT,
	withAbortSignal,
	contribute,
	defineFacet,
	method,
	obj,
	str,
	type Reference,
	type Context,
	type ThingId,
	ThingId as ThingKey,
} from "@earendil-works/pi-roam/v1";
import {
	Connection,
	admitOwner,
	callerKey,
	OwnerAccess,
	Things,
	makeThing,
	connectionFetch,
	placedFolder,
	RemoteExecutionEnv,
	remoteUploadsDir,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	keptTerminals,
	type MachineConnector,
	MachineHosts,
	machineGone,
	machineStatus,
	reconnectMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { Checkpoints, Credentials, Draft, Sprite } from "./contract.ts";
import {
	checkpoints,
	createSprite,
	forkSprite,
	openGuest,
	restrict,
	snapshotOperation,
	type Grant,
} from "./transport.ts";
import { serveChannels } from "./channels.ts";
import { spritesPlugin } from "./plugin.ts";

const RecordSchema = obj({ key: str() });
const Keys = spritesPlugin.document("keys", {
	schema: RecordSchema,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ key: "" }),
	checkpointWhen: () => true,
});
const Store = spritesPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		get: method(obj({ thing: ThingKey }), str()),
		set: method(obj({ thing: ThingKey, key: str() })),
		forget: method(obj({ thing: ThingKey })),
	},
});

function lookup(store: Reference<typeof Store>, secrets: Reference<typeof Secrets>) {
	return async (thing: ThingId, ctx: Context) => {
		const token = await store.get({ thing }, ctx);
		return withSecret(secrets, { thing, token }, (bytes) => JSON.parse(new TextDecoder().decode(bytes)) as Grant, ctx);
	};
}

async function verify(name: string, token: string, expectedId?: string) {
	const grant = await restrict(name, token);
	if (expectedId && grant.id !== expectedId) throw new Error("Sprite identity changed");
	const probe = new Connection({ transport: (nonce, events, signal) => openGuest(grant, nonce, events, signal) });
	try {
		await probe.info(AbortSignal.timeout(60000));
		return grant;
	} finally {
		await probe.close();
	}
}

function details({ name, id, expires }: Grant) {
	return { name, id, expires: new Date(expires).toISOString() };
}

async function save(
	store: Reference<typeof Store>,
	secrets: Reference<typeof Secrets>,
	thing: ThingId,
	grant: Grant,
	ctx: Context,
) {
	const value = new TextEncoder().encode(JSON.stringify(grant));
	try {
		const key = await secrets.put({ thing, value }, ctx);
		await store.set({ thing, key }, ctx);
		await secrets.keepOnly({ thing, tokens: [key] }, ctx);
	} finally {
		value.fill(0);
	}
}

export default defineFacet((host) => {
	// Serialize vault swaps with deletion so one owner cannot prune another owner's new key.
	const writes = new Map<ThingId, Promise<void>>();
	async function change<T>(thing: ThingId, run: () => Promise<T>) {
		const prior = writes.get(thing);
		const next = Promise.withResolvers<void>();
		writes.set(thing, next.promise);
		try {
			await prior;
			return await run();
		} finally {
			next.resolve();
			if (writes.get(thing) === next.promise) writes.delete(thing);
		}
	}
	host.serve(Store, (_, self) => {
		const keys = self.document(Keys);
		return {
			get: async ({ thing }, ctx) => {
				const row = await keys.get(thing, ctx);
				if (!row?.key) throw new Error("Sprite not attached");
				return row.key;
			},
			set: async ({ thing, key }, ctx) => {
				await keys.change(
					thing,
					(draft) => {
						draft.key = key;
					},
					ctx,
				);
				return null;
			},
			forget: async ({ thing }, ctx) => {
				await keys.retire(thing, ctx);
				return null;
			},
		};
	});
	const pending = new Map<string, { person: string; workspace: string; grant: Grant; until: number }>();
	function stage(person: string, workspace: string, grant: Grant) {
		const handle = randomBytes(32).toString("hex");
		pending.set(handle, { person, workspace, grant, until: Date.now() + 120000 });
		setTimeout(() => pending.delete(handle), 120000).unref();
		return { handle, id: grant.id };
	}
	host.serve(
		Draft,
		({ workspace }, principal) => {
			if (principal.kind !== "person") throw new Error("Owner required");
			const person = principal.person;
			function draft(grant: Grant) {
				for (const [key, old] of pending) if (old.person === person && old.workspace === workspace) pending.delete(key);
				return stage(person, workspace, grant);
			}
			return {
				verify: async ({ name, token }) => draft(await verify(name, token)),
				create: async ({ name, token }) => {
					const result = await createSprite(name, token);
					if ("problem" in result) return result;
					try {
						return draft(await verify(name, token, result.id));
					} catch {
						return {
							problem: `Created ${name} (${result.id}), but setup failed. Attach it with read and exec access or delete it in Sprites to stop charges.`,
						};
					}
				},
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		Credentials,
		({ machine }, principal, _, self) => {
			const store = self.get(Store, {});
			const secrets = self.get(Secrets, {});
			const get = lookup(store, secrets);
			return {
				details: async (ctx) => details(await get(machine, ctx)),
				renew: async ({ token }, ctx) => {
					if (principal.kind !== "person") throw new Error("Owner required");
					const old = await get(machine, ctx);
					const grant = await verify(old.name, token, old.id);
					return change(machine, async () => {
						const current = await get(machine, ctx);
						if (grant.id !== current.id || grant.expires <= current.expires || grant.expires <= Date.now())
							throw new Error("Expected a later expiry for the same Sprite");
						await save(store, secrets, machine, grant, BACKGROUND_CONTEXT);
						return details(grant);
					});
				},
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		Checkpoints,
		({ machine }, principal, _, self) => {
			if (principal.kind !== "person") throw new Error("Owner required");
			const get = lookup(self.get(Store, {}), self.get(Secrets, {}));
			async function authorize(
				token: string,
				operation: "checkpoint" | "restore" | "fork",
				ctx: Context,
				snapshot?: { id: string; created: string; comment: string },
			) {
				const current = await get(machine, ctx);
				const grant = await restrict(current.name, token, operation);
				if (grant.id !== current.id) throw new Error("Sprite identity changed");
				if (snapshot) {
					const latest = (await checkpoints(grant)).find((row) => row.id === snapshot.id);
					if (!latest || latest.created !== snapshot.created || latest.comment !== snapshot.comment)
						throw new Error("Checkpoint changed");
				}
				ctx.abortSignal?.throwIfAborted();
				return grant;
			}
			return {
				list: async (ctx) => checkpoints(await get(machine, ctx)),
				create: ({ token, comment }, ctx) =>
					change(machine, async () => {
						if (Buffer.byteLength(comment) > 512) throw new Error("Comment too long");
						return snapshotOperation(await authorize(token, "checkpoint", ctx), "checkpoint", { comment });
					}),
				fork: ({ workspace, name, token, snapshot }, ctx) =>
					change(machine, async () => {
						const things = await ctx.get(Things, {});
						const key = callerKey(principal);
						const here = await things.answerOf({ workspace, thing: workspace, callerKey: key }, ctx);
						const source = await things.answerOf({ workspace, thing: machine, callerKey: key }, ctx);
						if (!here?.makes?.includes(Sprite.name) || source?.kind !== Sprite.name)
							throw new Error("Cannot add machines here");
						const grant = await authorize(token, "fork", ctx, snapshot);
						const id = await forkSprite(grant, snapshot.id, name, token);
						try {
							const child = await verify(name, token, id);
							const { handle } = stage(principal.person, workspace, child);
							try {
								await makeThing(
									things,
									Sprite,
									{ workspace, name, input: { handle }, by: { kind: "person", person: principal.person } },
									ctx,
								);
							} finally {
								pending.delete(handle);
							}
							return `Added ${name} from ${snapshot.id}. Choose it as a machine in a new session.`;
						} catch {
							return `Forked ${name} (${id}). Check Machines and attach it if missing, or delete it in Sprites to stop charges.`;
						}
					}),
				restore: ({ token, snapshot, confirm }, ctx) =>
					change(machine, async () => {
						const grant = await authorize(token, "restore", ctx, snapshot);
						if (confirm !== grant.name) throw new Error("Confirm the Sprite name");
						await snapshotOperation(grant, "restore", { id: snapshot.id });
						await reconnectMachine(machine, ctx);
						return null;
					}),
			};
		},
		{ admit: admitOwner },
	);
	serveChannels(host, (self) => lookup(self.get(Store, {}), self.get(Secrets, {})));
	thingServer(host, Sprite, {
		policy: { restrict: {} },
		making: async ({ thing, workspace, input, by }, ctx) => {
			if (by.kind !== "person") throw new Error("Owner required");
			const access = await ctx.get(OwnerAccess, { callerKey: callerKey({ ...by, name: "" }) });
			const staged = pending.get(input.handle);
			if (
				!access.owner.value ||
				!staged ||
				staged.person !== by.person ||
				staged.workspace !== workspace ||
				staged.until <= Date.now()
			)
				throw new Error("Verify this Sprite again as the owner");
			pending.delete(input.handle);
			await save(await ctx.get(Store, {}), await ctx.get(Secrets, {}), thing, staged.grant, ctx);
		},
		implement: ({ self, thing }) => ({ status: machineStatus(self, thing) }),
		deleted: (thing, ctx) =>
			change(thing, async () => {
				await machineGone(thing, ctx);
				await (await ctx.get(Store, {})).forget({ thing }, ctx);
				await (await ctx.get(Secrets, {})).keepOnly({ thing }, ctx);
			}),
	});
	contribute(host, spritesPlugin.id("connector"), (part) => {
		part.contribute(MachineHosts, connector(lookup(part.get(Store, {}), part.get(Secrets, {}))));
	});
});

export function connector(get: ReturnType<typeof lookup>): MachineConnector {
	return {
		kind: Sprite.name,
		async connect(machine, context) {
			const connection = new Connection({
				transport: async (nonce, events, signal) =>
					openGuest(await get(machine, withAbortSignal(signal, BACKGROUND_CONTEXT)), nonce, events, signal),
			});
			try {
				const info = await connection.info(context.abortSignal);
				const env = new RemoteExecutionEnv({ connection, id: `fly.sprites:${machine}`, cwd: "/" });
				const home = await placedFolder(env, info.home, context);
				if (!home.ok) throw home.error;
				const terminals = keptTerminals(connection);
				const http = connectionFetch(connection);
				return {
					host: {
						env,
						home: home.value,
						hidden: [],
						platform: "posix",
						terminals,
						uploads: remoteUploadsDir(info),
						fetch: http.fetch,
					},
					close() {
						http.close();
						return connection.close();
					},
				};
			} catch (error) {
				await connection.close();
				throw error;
			}
		},
	};
}

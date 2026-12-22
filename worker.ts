import {
	contribute,
	defineFacet,
	type Ctx,
	type PiRoamPrincipal,
	type WorkspaceId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	Connection,
	connectionFetch,
	openProcess,
	RemoteExecutionEnv,
	remoteUploadsDir,
} from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Channel, Sprite } from "./contract.ts";
import { spritesPlugin } from "./plugin.ts";

function connect(ctx: Ctx<PiRoamPrincipal>, machine: MachineId, workspace: WorkspaceId) {
	const connection = new Connection({
		transport: async (nonce, events, signal) => {
			const ref = await ctx.get(Channel, { machine, workspace, nonce });
			let closed = false;
			function close() {
				if (!closed) {
					closed = true;
					ref.release();
					signal.removeEventListener("abort", close);
				}
			}
			function lost() {
				if (!closed) {
					close();
					events.end("Sprite access ended");
				}
			}
			if (signal.aborted) {
				close();
				signal.throwIfAborted();
			}
			signal.addEventListener("abort", close, { once: true });
			async function pump() {
				while (!closed) {
					const chunk = await ref.read(ctx);
					if (!chunk.length) break;
					events.data(chunk);
				}
				lost();
			}
			void pump().catch(lost);
			let sent = Promise.resolve();
			return {
				close,
				write(data) {
					for (let i = 0; i < data.length; i += 262144) {
						const chunk = data.slice(i, i + 262144);
						sent = sent
							.then(async () => {
								if (!closed) await ref.write({ chunk }, ctx);
							})
							.catch(lost);
					}
				},
			};
		},
	});
	return { connection, http: connectionFetch(connection) };
}

export default defineFacet((host, self) => {
	thingHarness(self, Sprite);
	contribute(host, spritesPlugin.id("envs"), (part) => {
		const links = new Map<string, ReturnType<typeof connect>>();
		const live = Promise.withResolvers<Ctx<PiRoamPrincipal>>();
		part.onLive(async (ctx) => {
			live.resolve(ctx);
			try {
				await untilAborted(ctx);
			} finally {
				for (const link of links.values()) {
					link.http.close();
					link.connection.close();
				}
				links.clear();
			}
		});
		async function link(machine: MachineId, workspace: WorkspaceId) {
			const ctx = await live.promise;
			ctx.abortSignal?.throwIfAborted();
			const key = JSON.stringify([machine, workspace]);
			let current = links.get(key);
			if (!current) {
				current = connect(ctx, machine, workspace);
				links.set(key, current);
			}
			return current;
		}
		part.contribute(MachineEnvs, [
			{
				kind: Sprite.name,
				env: async (machine, workspace, { folder }) =>
					new RemoteExecutionEnv({
						connection: (await link(machine, workspace)).connection,
						id: `fly.sprites:${machine}`,
						cwd: folder,
					}),
				process: async (machine, workspace, { folder }, options) =>
					openProcess((await link(machine, workspace)).connection, { ...options, cwd: folder }),
				fetch: async (machine, workspace, input, init) => (await link(machine, workspace)).http.fetch(input, init),
				uploads: async (machine, workspace, ctx) =>
					remoteUploadsDir(await (await link(machine, workspace)).connection.info(ctx.abortSignal)),
			},
		]);
	});
});

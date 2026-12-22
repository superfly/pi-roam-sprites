import { PassThrough } from "node:stream";
import {
	allow,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	type Self,
	type ThingId,
	type Context,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { Channel, Sprite } from "./contract.ts";
import { openGuest, type Grant } from "./transport.ts";

const allowed = allow({});
const refused = deny("Sprite Work permission required");

export function serveChannels(
	host: FacetHost<PiRoamPrincipal>,
	lookup: (self: Self<PiRoamPrincipal>) => (thing: ThingId, ctx: Context) => Promise<Grant>,
) {
	host.serve(
		Channel,
		({ machine, nonce }, _principal, _admission, self) => {
			const get = lookup(self);
			const output = new PassThrough({ highWaterMark: 256 * 1024 });
			const reader = output.iterator();
			const link = self.open(
				async (ctx) => {
					ctx.abortSignal?.throwIfAborted();
					return openGuest(
						await get(machine, ctx),
						nonce,
						{
							data(bytes, socket) {
								if (!output.write(bytes) && !socket.isPaused) {
									socket.pause();
									output.once("drain", () => socket.resume());
								}
							},
							log() {},
							end() {
								output.end();
							},
						},
						ctx.abortSignal,
					);
				},
				(opened) => opened.close(),
			);
			return {
				read: async () => {
					const next = await reader.next();
					return next.done ? new Uint8Array() : new Uint8Array(next.value);
				},
				write: async ({ chunk }) => {
					link.value.write(chunk);
					return null;
				},
			};
		},
		{
			admit: ({ workspace, machine }, principal, self) => {
				const caller = callerOfPrincipal(principal);
				if (principal.kind !== "worker" || caller.kind !== "agent" || workspace !== principal.session)
					return constant(refused);
				return self.derive([givesTo(self, workspace, caller)], ([answers]) => {
					const answer = Object.hasOwn(answers, machine) ? answers[machine] : undefined;
					return answer?.kind === Sprite.name && machineAvailable(caller, answer) ? allowed : refused;
				});
			},
		},
	);
}

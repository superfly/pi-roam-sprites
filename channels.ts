import { PassThrough } from "node:stream";
import {
	allow,
	constant,
	deny,
	BACKGROUND_CONTEXT,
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
			const output = new PassThrough({ highWaterMark: 16 * 1024 * 1024 });
			const reader = output.iterator();
			const controller = new AbortController();
			const link = self.open(
				async () =>
					openGuest(
						await get(machine, BACKGROUND_CONTEXT),
						nonce,
						{
							data(bytes) {
								if (!output.write(bytes)) controller.abort();
							},
							log() {},
							end() {
								output.end();
							},
						},
						controller.signal,
					),
				async (opened) => {
					output.end();
					controller.abort();
					await opened.close();
				},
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

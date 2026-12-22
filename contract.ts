import { admin, arr, bytes, method, obj, Server, str, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Machine, MachineId } from "@earendil-works/pi-roam/v1/environments";
import { spritesPlugin } from "./plugin.ts";

export const Sprite = spritesPlugin.thing("sprite", {
	implements: Machine,
	version: 1,
	make: { atLeast: admin, for: "people" },
	input: obj({ handle: str({ pattern: "^[a-f0-9]{64}$" }) }),
	ticks: {},
});

const Token = str({ min: 1, max: 16384 });
const Name = str({ min: 1, max: 63, pattern: "^[a-z0-9][a-z0-9-]*$" });
const Details = obj({ name: str(), id: str(), expires: str() });
const Snapshot = obj({ id: str({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$" }), created: str(), comment: str() });

export const Checkpoints = spritesPlugin.remote("checkpoints", {
	version: 1,
	params: { machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		list: method(undefined, arr(Snapshot)),
		create: method(obj({ token: Token, comment: str({ max: 512 }) }), str()),
		fork: method(obj({ workspace: WorkspaceId, name: Name, token: Token, snapshot: Snapshot }), str()),
		restore: method(obj({ token: Token, snapshot: Snapshot, confirm: str({ max: 63 }) })),
	},
});

export const Credentials = spritesPlugin.remote("credentials", {
	version: 1,
	params: { machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		details: method(undefined, Details),
		renew: method(obj({ token: Token }), Details),
	},
});

const Target = obj({ name: Name, token: Token });
const Verified = obj({ handle: str(), id: str() });

export const Draft = spritesPlugin.remote("draft", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		verify: method(Target, Verified),
		create: method(Target, union([Verified, obj({ problem: str() })])),
	},
});

// A channel is held by one admitted worker for one pi-env connection. Only protocol bytes cross it.
export const Channel = spritesPlugin.remote("channel", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId, nonce: str({ pattern: "^[a-f0-9]{32}$" }) },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { read: method(undefined, bytes()), write: method(obj({ chunk: bytes({ max: 262144 }) })) },
});

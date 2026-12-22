import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { ids, machineConnectorCases } from "@earendil-works/pi-roam/v1/testing";
import { connector } from "../server.ts";

import { restrict } from "../transport.ts";
const grant = await restrict(process.env.ROAM_SPRITE!, process.env.SPRITE_TOKEN!);
machineConnectorCases("Fly Sprite", async () => ({
	connector: connector(async () => grant),
	machine: ids.thing("sprite", Machine),
}));

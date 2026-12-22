import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ComputerIcon,
	RowHeading,
	thingPage,
	useHeld,
	useAction,
	useMakeState,
	type MakeProps,
	type MakeState,
	type ThingSettingsProps,
} from "@earendil-works/pi-roam/v1/web";
import { Button, Field, Input, SegmentedControl, Stack, Text } from "@earendil-works/elanor-react";
import { useState, useEffect } from "react";
import { MachineSettingsExtras } from "@earendil-works/pi-roam/v1/web/environments";
import { Checkpoints, Credentials, Draft, Sprite } from "./contract.ts";
import { spritesPlugin } from "./plugin.ts";

const messages = spritesPlugin.messages({ en: { title: "Fly Sprite" }, de: { title: "Fly Sprite" } });

type InputData = { handle: string };
function Attach({ workspace, onState, blocked }: MakeProps<InputData>) {
	const held = useHeld(Draft, { workspace }, [] as const);
	const draft = held.kind === "ready" ? held.held : undefined;
	const action = useAction(draft);
	const [mode, setMode] = useState<"attach" | "create">("attach");
	const creating = mode === "create";
	const [problem, setProblem] = useState("");
	const [name, setName] = useState("");
	const [token, setToken] = useState("");
	const [verified, setVerified] = useState<{ handle: string; id: string }>();
	const disabled = blocked || action.pending;
	useEffect(() => {
		if (verified) {
			const timer = setTimeout(() => {
				setVerified(undefined);
				if (creating) {
					setMode("attach");
					setProblem("Your Sprite still exists. Verify it again to attach it.");
				}
			}, 115000);
			return () => clearTimeout(timer);
		}
	}, [verified, creating]);
	useMakeState(
		onState,
		(): MakeState<InputData> =>
			verified && draft
				? { kind: "ready", name, input: { handle: verified.handle } }
				: {
						kind: "missing",
						name,
						line: creating ? "Create the Sprite first, then choose Make." : "Verify a Sprite before attaching it.",
					},
		[name, verified, draft, creating],
	);
	if (!draft)
		return <Text>{held.kind === "loading" ? "Checking permissions…" : "Only a Pi owner can attach a Sprite."}</Text>;
	if (!globalThis.isSecureContext) return <Text>Open Pi over HTTPS or localhost to enter a Sprites token.</Text>;
	if (creating && verified)
		return (
			<Stack align="stretch" gap="small">
				<Text>Created and connected to {name}.</Text>
				<Text>Sprite ID: {verified.id}</Text>
				<Text>
					Choose Make within two minutes to add this machine to Pi. People with Use and agents with Work get a shell on
					the whole Sprite.
				</Text>
				<Text>The Sprite is already running. Closing this window won’t delete it.</Text>
			</Stack>
		);
	return (
		<Stack align="stretch" gap="small">
			<SegmentedControl.Root<"attach" | "create">
				aria-label="Sprite setup"
				value={[mode]}
				disabled={disabled}
				onValueChange={([next]) => {
					if (!next || next === mode) return;
					setMode(next);
					setToken("");
					setVerified(undefined);
					setProblem("");
				}}
			>
				<SegmentedControl.Item value="attach">Attach existing</SegmentedControl.Item>
				<SegmentedControl.Item value="create">Create new</SegmentedControl.Item>
			</SegmentedControl.Root>
			<Field.Root>
				<Field.Label>Sprite name</Field.Label>
				<Input
					autoComplete="off"
					value={name}
					disabled={disabled}
					onValueChange={(value) => {
						setVerified(undefined);
						setProblem("");
						setName(value);
					}}
				/>
				{creating && (
					<Field.Description>
						Use 1–63 lowercase letters, digits or single hyphens. Start with a letter or digit.
					</Field.Description>
				)}
			</Field.Root>
			<Field.Root>
				<Field.Label>Sprites API token</Field.Label>
				<Input
					type="password"
					autoComplete="new-password"
					value={token}
					disabled={disabled}
					onValueChange={(value) => {
						setVerified(undefined);
						setProblem("");
						setToken(value);
					}}
				/>
				<Field.Description>
					{creating ? "Use a short-lived token with create, read and exec permissions. " : "Use a short-lived token. "}
					Pi saves only read and exec access for this Sprite, for up to seven days.
				</Field.Description>
			</Field.Root>
			<Text>
				{problem ||
					(creating
						? "Create Sprite starts a billable Sprite and installs pi-env. Closing this window or removing it from Pi won’t delete the Sprite."
						: "Verification installs Roam’s pi-env in the Sprite’s cache if needed.")}
			</Text>
			<Button
				disabled={disabled || !token.trim() || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(name) || name.includes("--")}
				onClick={() =>
					action
						.run(async (ctx) => {
							setToken("");
							setVerified(undefined);
							setProblem("");
							const target = { name, token: token.trim() };
							const result = creating ? await draft.plain.create(target, ctx) : await draft.plain.verify(target, ctx);
							if ("problem" in result) setProblem(result.problem);
							else setVerified(result);
						})
						.then((result) => {
							if (result.kind === "failed")
								setProblem(
									creating
										? `Could not confirm creation. Check Sprites for ${name} before trying again.`
										: "Could not connect. Check the name, read and exec access, and space in the Sprite’s home folder.",
								);
						})
				}
			>
				{creating
					? action.pending
						? "Creating and connecting…"
						: "Create Sprite"
					: action.pending
						? "Checking connection…"
						: "Verify connection"}
			</Button>
			{verified && (
				<Text>
					Connected to {name} ({verified.id}). Choose Make within two minutes.
				</Text>
			)}
			<Text>People with Use and agents with Work here get a shell on the whole Sprite.</Text>
		</Stack>
	);
}

type Snapshot = { id: string; created: string; comment: string };

type Settings = Pick<ThingSettingsProps<typeof Sprite>, "thing" | "workspace">;
type HistoryForm = "create" | (Snapshot & { operation: "fork" | "restore" });
function History({ thing, workspace, name }: Settings & { name: string }) {
	const held = useHeld(Checkpoints, { machine: thing }, [] as const);
	const access = held.kind === "ready" ? held.held : undefined;
	const action = useAction(access);
	const load = useAction(access);
	const [rows, setRows] = useState<readonly Snapshot[]>();
	const [form, setForm] = useState<HistoryForm>();
	const [token, setToken] = useState("");
	const [text, setText] = useState("");
	const [notice, setNotice] = useState("");
	const [revision, setRevision] = useState(0);
	useEffect(() => {
		if (access) void load.run(async (ctx) => setRows(await access.plain.list(ctx)));
	}, [access, load.run, revision]);
	if (!access) return null;
	function open(next?: HistoryForm) {
		setForm(next);
		setText("");
		setToken("");
		setNotice("");
	}
	const busy = action.pending || load.pending;
	const creating = form === "create";
	const forking = !creating && form?.operation === "fork";
	const validFork = text !== name && /^[a-z0-9][a-z0-9-]{0,62}$/.test(text) && !text.includes("--");
	const tooLong = new TextEncoder().encode(text).length > 512;
	return (
		<Stack gap="small" align="stretch">
			<RowHeading>Checkpoints</RowHeading>
			{notice && <Text>{notice}</Text>}
			{form ? (
				<>
					{creating ? (
						<Text>Save files and services, excluding running processes.</Text>
					) : forking ? (
						<>
							<Text>
								Fork {name} at {form.id}? {form.comment}
							</Text>
							<Text>
								This creates a separate billable Sprite in this workspace. The original stays unchanged. People with Use
								and agents with Work can access copied files, including secrets, and services.
							</Text>
						</>
					) : (
						<>
							<Text>
								Restore {form.id} on {name}? {form.comment}
							</Text>
							<Text>
								This restarts the Sprite for everyone. All files and service changes since this checkpoint will be lost.
							</Text>
						</>
					)}
					<Field.Root>
						<Field.Label>
							{creating ? "Checkpoint comment (optional)" : forking ? "New Sprite name" : `Type ${name} to confirm`}
						</Field.Label>
						<Input value={text} disabled={busy} autoComplete="off" onValueChange={setText} />
						{forking && !validFork && (
							<Field.Description>
								Choose a different name with 1–63 lowercase letters, digits or single hyphens. Start with a letter or
								digit.
							</Field.Description>
						)}
						{creating && tooLong && <Field.Description>Use at most 512 bytes.</Field.Description>}
					</Field.Root>
					<Field.Root>
						<Field.Label>Sprites API token</Field.Label>
						<Input type="password" value={token} disabled={busy} autoComplete="new-password" onValueChange={setToken} />
						<Field.Description>
							{forking
								? "Requires read and fork on the original, create permission, and read and exec on the copy. Pi saves only read and exec for the copy."
								: `Requires ${creating ? "read and checkpoint" : "read, restore, services and automations"} access to this Sprite. Pi won’t save this token.`}
						</Field.Description>
					</Field.Root>
					<Button
						semantic={creating || forking ? undefined : "negative"}
						disabled={busy || !token.trim() || (creating ? tooLong : forking ? !validFork : text !== name)}
						onClick={async () => {
							const result = await action.run(async (ctx) => {
								setToken("");
								setNotice("");
								if (creating)
									return `Saved checkpoint ${await access.plain.create({ token: token.trim(), comment: text.trim() }, ctx)}.`;
								const { operation, ...snapshot } = form;
								if (operation === "fork")
									return access.plain.fork({ workspace, name: text, token: token.trim(), snapshot }, ctx);
								await access.plain.restore({ token: token.trim(), snapshot, confirm: text }, ctx);
								return `Restored ${form.id}. Reopen any disconnected terminals.`;
							});
							if (result.kind === "done") {
								open();
								setNotice(result.value);
								setRevision((v) => v + 1);
							} else if (result.kind === "failed") {
								setNotice(
									forking
										? `Could not confirm the fork. Check Sprites for ${text} before retrying.`
										: "Could not confirm completion. Check the Sprite and token permissions before retrying.",
								);
							}
						}}
					>
						{creating
							? busy
								? "Saving…"
								: "Save checkpoint"
							: forking
								? busy
									? "Forking…"
									: `Fork ${form.id} into new Sprite`
								: busy
									? "Restoring…"
									: `Restore ${form.id} and restart`}
					</Button>
					<Button hierarchy="tertiary" disabled={busy} onClick={() => open()}>
						Cancel
					</Button>
				</>
			) : (
				<>
					<Stack direction="row" gap="small">
						<Button hierarchy="secondary" disabled={busy} onClick={() => open("create")}>
							New checkpoint
						</Button>
						<Button
							hierarchy="tertiary"
							disabled={busy}
							onClick={() => {
								setNotice("");
								setRevision((v) => v + 1);
							}}
						>
							Refresh
						</Button>
					</Stack>
					{busy ? (
						<Text>Loading checkpoints…</Text>
					) : load.error ? (
						<Text>Could not load checkpoints. Check access and refresh.</Text>
					) : rows?.length === 0 ? (
						<Text>No checkpoints yet.</Text>
					) : (
						rows?.map((row) => (
							<Stack key={row.id} gap="small" align="stretch">
								<Text>
									{row.id}
									{row.created && ` · ${new Date(row.created).toLocaleString()}`}
								</Text>
								{row.comment && <Text>{row.comment}</Text>}
								<Stack direction="row" gap="small">
									<Button hierarchy="secondary" onClick={() => open({ ...row, operation: "fork" })}>
										Fork {row.id}…
									</Button>
									<Button hierarchy="secondary" onClick={() => open({ ...row, operation: "restore" })}>
										Restore {row.id}…
									</Button>
								</Stack>
							</Stack>
						))
					)}
				</>
			)}
		</Stack>
	);
}

function Renewal({ thing, workspace }: Settings) {
	const held = useHeld(Credentials, { machine: thing }, [] as const);
	const access = held.kind === "ready" ? held.held : undefined;
	const action = useAction(access);
	const [info, setInfo] = useState<{ name: string; id: string; expires: string }>();
	const [token, setToken] = useState("");
	const [renewed, setRenewed] = useState(false);
	useEffect(() => {
		if (access) void action.run(async (ctx) => setInfo(await access.plain.details(ctx)));
	}, [access, action.run]);
	const [expired, setExpired] = useState(false);
	useEffect(() => {
		if (!info) return;
		const remaining = Date.parse(info.expires) - Date.now();
		setExpired(remaining <= 0);
		if (remaining > 0) {
			const timer = setTimeout(() => setExpired(true), remaining);
			return () => clearTimeout(timer);
		}
	}, [info]);
	if (!access)
		return <Text>{held.kind === "loading" ? "Checking permissions…" : "Only a Pi owner can renew access."}</Text>;
	if (!info)
		return (
			<Text>
				{action.error ? "Could not read Sprite access. Reopen settings to retry." : "Checking Sprite access…"}
			</Text>
		);
	const expiry = new Date(info.expires);
	return (
		<Stack align="stretch" gap="small">
			<Text>Sprite: {info.name}</Text>
			<Text>ID: {info.id}</Text>
			<Text>
				{expired ? "Access expired" : "Access expires"} {expiry.toLocaleString()}.
			</Text>
			{globalThis.isSecureContext ? (
				<>
					<Field.Root>
						<Field.Label>New Sprites API token</Field.Label>
						<Input
							type="password"
							autoComplete="new-password"
							value={token}
							disabled={action.pending}
							onValueChange={(value) => {
								setToken(value);
								setRenewed(false);
							}}
						/>
						<Field.Description>
							Use a later expiry for this Sprite. Pi saves read and exec access for up to seven days.
						</Field.Description>
					</Field.Root>
					<Button
						disabled={!token.trim() || action.pending}
						onClick={() =>
							action.run(async (ctx) => {
								setToken("");
								setInfo(await access.plain.renew({ token: token.trim() }, ctx));
								setRenewed(true);
							})
						}
					>
						{action.pending ? "Verifying access…" : "Renew access"}
					</Button>
					{action.error && (
						<Text>Could not renew. Check that the token allows read and exec on this Sprite and expires later.</Text>
					)}
					{renewed && !expired && <Text>Access renewed. New connections use the new token.</Text>}
					{!expired && <History key={info.expires} workspace={workspace} thing={thing} name={info.name} />}
				</>
			) : (
				<Text>Open Pi over HTTPS or localhost to renew access.</Text>
			)}
		</Stack>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, Sprite, {
		title: messages.message("title"),
		icon: ComputerIcon,
		views: [],
		configuration: true,
		make: { component: Attach },
		settings: {
			component: ({ workspace, thing, readOnly }) => (
				<>
					{!readOnly && <Renewal key={thing} workspace={workspace} thing={thing} />}
					<MachineSettingsExtras machine={thing} readOnly={readOnly} workspace={workspace} />
				</>
			),
		},
	});
	self.contribute(Translations, messages.translations);
});

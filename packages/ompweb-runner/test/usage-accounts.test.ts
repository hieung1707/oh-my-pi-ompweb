import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AuthStorage, SqliteAuthCredentialStore } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { getAgentDbPath, setAgentDir } from "@oh-my-pi/pi-utils";
import { Database } from "bun:sqlite";
import { agentsCommands } from "../src/commands/agents";
import type { CommandContext } from "../src/commands/types";

describe("usage accounts", () => {
	const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
	let dir: string;
	let storage: AuthStorage;
	let ctx: CommandContext;
	const refreshed: string[] = [];

	beforeEach(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "ompweb-runner-usage-"));
		setAgentDir(dir);
		fs.mkdirSync(path.dirname(getAgentDbPath()), { recursive: true });
		const store = new SqliteAuthCredentialStore(new Database(getAgentDbPath()));
		await store.saveOAuth("anthropic", {
			access: "access-a",
			refresh: "refresh-a",
			expires: Date.now() + 60_000,
			accountId: "account-a",
			email: "a@example.com",
		});
		storage = new AuthStorage(store);
		await storage.credentials.reload();
		refreshed.length = 0;
		const session = {
			modelRegistry: {
				authStorage: storage,
				refreshProvider: async (provider: string) => {
					refreshed.push(provider);
				},
			},
			refreshScopedModels: async () => {},
		} as unknown as AgentSession;
		ctx = { session, send: () => {} };
	});

	afterEach(() => {
		storage.close();
		if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else setAgentDir(previousAgentDir);
		fs.rmSync(dir, { recursive: true, force: true });
	});

	type UsageAccount = { credentialId: number; provider: string; email?: string; paused: boolean };
	const list = async (): Promise<UsageAccount[]> => {
		// The handler returns the `res` frame's data untyped.
		const result = (await agentsCommands.get_usage_accounts(ctx, {})) as { accounts: UsageAccount[] };
		return result.accounts;
	};

	it("pauses an account without signing it out and resumes it", async () => {
		const [account] = await list();
		expect(account).toMatchObject({
			provider: "anthropic",
			email: "a@example.com",
			accountId: "account-a",
			paused: false,
		});
		const { credentialId } = account;

		await agentsCommands.set_account_paused(ctx, { providerId: "anthropic", credentialId, paused: true });
		expect(await list()).toEqual([expect.objectContaining({ credentialId, paused: true, email: "a@example.com" })]);
		expect(storage.credentials.list("anthropic")).toEqual([]);

		await agentsCommands.set_account_paused(ctx, { providerId: "anthropic", credentialId, paused: false });
		expect(await list()).toEqual([expect.objectContaining({ credentialId, paused: false })]);
		expect(refreshed).toEqual(["anthropic", "anthropic"]);
	});

	it("refuses to resume an account it did not pause", async () => {
		const [account] = await list();
		const { credentialId } = account;
		await storage.credentials.disable(credentialId, "revoked");
		await expect(
			agentsCommands.set_account_paused(ctx, { providerId: "anthropic", credentialId, paused: false }),
		).rejects.toThrow("is not paused");
		expect(await list()).toEqual([]);
	});

	it("rejects malformed arguments", async () => {
		await expect(
			agentsCommands.set_account_paused(ctx, { providerId: "anthropic", credentialId: "1", paused: true }),
		).rejects.toThrow("credentialId an integer");
	});
});

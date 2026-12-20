/**
 * `runRootCommand`'s `runSessionHost` dependency: an embedder runs the fully started session in its own
 * host instead of the TUI, print or RPC modes.
 */
import { afterEach, expect, it, vi } from "bun:test";
import { type Args, parseArgs } from "@oh-my-pi/pi-coding-agent/cli/args";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { clearOmpExtensionCliRoots } from "@oh-my-pi/pi-coding-agent/discovery/omp-extension-roots";
import { runRootCommand, type SessionHostContext } from "@oh-my-pi/pi-coding-agent/main";
import type { CreateAgentSessionOptions, CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";
import { logger, TempDir } from "@oh-my-pi/pi-utils";
import { restoreEnvValue } from "./helpers/settings-test-state";

const tempDirs: TempDir[] = [];
const previousNoPty = process.env.PI_NO_PTY;
const previousNoTitle = process.env.PI_NO_TITLE;

afterEach(async () => {
	clearOmpExtensionCliRoots();
	restoreEnvValue("PI_NO_PTY", previousNoPty);
	restoreEnvValue("PI_NO_TITLE", previousNoTitle);
	await Promise.all(tempDirs.splice(0).map(dir => dir.remove()));
});

function launchArgs(sessionDir: string): Args {
	const parsed = parseArgs([]);
	parsed.noExtensions = true;
	parsed.noSkills = true;
	parsed.noRules = true;
	parsed.noTools = true;
	parsed.noLsp = true;
	parsed.sessionDir = sessionDir;
	return parsed;
}

it("hands one fully started session to the headless host instead of interactive, print, or RPC mode", async () => {
	delete process.env.PI_NO_PTY;
	delete process.env.PI_NO_TITLE;
	const dir = TempDir.createSync("@pi-session-host-");
	tempDirs.push(dir);
	const authStorage = await AuthStorage.create(":memory:");
	const manager = SessionManager.create(dir.path(), `${dir.path()}/sessions`);
	// No model: print and RPC launches stop at "No models available"; a host lets its user log in first.
	const session = {
		extensionRunner: undefined,
		model: undefined,
		settings: Settings.isolated(),
		sessionManager: manager,
		subscribe: () => {},
		addDisposer: () => {},
		setScopedModelsRefresher: () => {},
		getAllToolNames: () => [],
		validateRetryFallbackChains: () => {},
		dispose: () => manager.close(),
	} as unknown as AgentSession;
	const setToolUIContext = vi.fn();
	const mcpManager = { marker: "runner-mcp" };
	let sessionOptions: CreateAgentSessionOptions | undefined;
	let hosted: { session: AgentSession; host: SessionHostContext } | undefined;
	const runSessionHost = vi.fn(async (hostedSession: AgentSession, host: SessionHostContext) => {
		hosted = { session: hostedSession, host };
	});
	try {
		await runRootCommand(launchArgs(dir.path()), [], {
			discoverAuthStorage: async () => authStorage,
			settings: Settings.isolated({ "marketplace.autoUpdate": "off" }),
			createAgentSession: async options => {
				sessionOptions = options;
				return { session, setToolUIContext, mcpManager } as unknown as CreateAgentSessionResult;
			},
			runSessionHost,
		});
	} finally {
		logger.endTiming();
		authStorage.close();
		await manager.close().catch(() => undefined);
	}

	expect(runSessionHost).toHaveBeenCalledTimes(1);
	expect(hosted?.session).toBe(session);
	expect(hosted?.host.setToolUIContext).toBe(setToolUIContext);
	expect(hosted?.host.eventBus).toBeInstanceOf(EventBus);
	expect(hosted?.host.subagentEventBus).toBeInstanceOf(EventBus);
	expect(hosted?.host.subagentEventBus).not.toBe(hosted?.host.eventBus);
	expect(hosted?.host.mcpManager).toBe(mcpManager);
	expect(sessionOptions?.hasUI).toBe(true);
	expect(sessionOptions?.printMode).toBe(false);
	expect(sessionOptions?.showsTitle).toBe(true);
	expect(sessionOptions?.backgroundLifecycle).toBe("externalHost");
	expect(process.env.PI_NO_PTY).toBe("1");
	expect(process.env.PI_NO_TITLE).toBe("1");
}, 15_000);

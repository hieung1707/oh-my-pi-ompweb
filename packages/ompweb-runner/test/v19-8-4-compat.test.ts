import { describe, expect, it } from "bun:test";
import * as path from "node:path";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { TempDir } from "@oh-my-pi/pi-utils";
import { VERSION } from "@oh-my-pi/pi-utils/dirs";
import { CHANNEL_PROTO } from "../src/channel";
import { RUNNER_PROTOCOL, runnerInfoLine } from "../src/protocol";

const SESSION_ID = "6c704bd3-57a2-4e36-b60e-e28f43a2e22f";
const fixturePath = path.join(import.meta.dir, "fixtures", "session-v3.jsonl");

describe("v19.8.4 runner compatibility", () => {
	it("keeps protocol 1 on both runner contracts", () => {
		expect(RUNNER_PROTOCOL).toBe(1);
		expect(CHANNEL_PROTO).toBe(1);
		expect(VERSION).toMatch(/^19\.8\.4(?:-int\.|$)/);
		expect(JSON.parse(runnerInfoLine(VERSION))).toEqual({ protocol: 1, omp: VERSION });
	});

	it("resumes the same schema-v3 id and path without dropping unknown optional fields", async () => {
		const manager = await SessionManager.open(fixturePath, undefined, undefined, { throwIfMissing: true, suppressBreadcrumb: true });
		try {
			expect(manager.getSessionId()).toBe(SESSION_ID);
			expect(manager.getSessionFile()).toBe(path.resolve(fixturePath));
			const branch = manager.getBranch() as unknown as Array<Record<string, unknown>>;
			expect(branch[0]?.futureOptional).toEqual({ preserve: ["unknown", "fields"] });
		} finally {
			await manager.close();
		}
	});

	it("rejects malformed JSONL visibly instead of replacing it with a new session", async () => {
		using dir = TempDir.createSync("ompweb-malformed-session-");
		const malformedPath = dir.join("malformed.jsonl");
		await Bun.write(malformedPath, "{not-json}\n");
		await expect(SessionManager.open(malformedPath, undefined, undefined, { throwIfMissing: true, suppressBreadcrumb: true })).rejects.toThrow(
			/the session header is missing or malformed\. The file was not modified\./,
		);
		expect(await Bun.file(malformedPath).bytes()).toEqual(new TextEncoder().encode("{not-json}\n"));
	});
});

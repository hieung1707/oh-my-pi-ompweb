import { describe, expect, it } from "bun:test";
import * as path from "node:path";
import { parse } from "yaml";

interface WorkflowStep {
	name?: string;
	uses?: string;
	run?: string;
	with?: Record<string, unknown>;
	env?: Record<string, unknown>;
}

interface Workflow {
	on: Record<string, unknown>;
	permissions: Record<string, string>;
	jobs: Record<
		string,
		{
			"runs-on": string;
			strategy?: unknown;
			steps: WorkflowStep[];
		}
	>;
}

const workflowPath = path.join(import.meta.dir, "../../../.github/workflows/ompweb-runner-release.yml");
const workflow = parse(await Bun.file(workflowPath).text()) as Workflow;
const release = workflow.jobs.release;
const steps = release.steps;
const scripts = steps.map(step => step.run ?? "");
const script = scripts.join("\n");
const stepNamed = (name: string): WorkflowStep => {
	const step = steps.find(candidate => candidate.name === name);
	expect(step, `missing workflow step: ${name}`).toBeDefined();
	return step as WorkflowStep;
};

describe("ompweb runner release workflow", () => {
	it("runs only for the integration branch or an explicit dispatch on Ubuntu Linux x64", () => {
		expect(workflow.on).toEqual({ workflow_dispatch: null, push: { branches: ["integration/omp-19.8.4"] } });
		expect(Object.keys(workflow.jobs)).toEqual(["release"]);
		expect(release["runs-on"]).toBe("ubuntu-latest");
		expect(release.strategy).toBeUndefined();
		expect(script).toContain("build-binary.ts linux-x64");
		expect(script).toContain("bazel-natives.ts linux-x64");
		expect(script).not.toMatch(/linux-arm64|darwin-(?:x64|arm64)|windows-x64|bun-windows/);
	});

	it("checks out full history with release write permission and reuses the existing setup actions", () => {
		expect(workflow.permissions).toEqual({ contents: "write" });
		const checkout = steps.find(step => step.uses?.startsWith("actions/checkout@"));
		expect(checkout?.uses).toMatch(/^actions\/checkout@[0-9a-f]{40}$/);
		expect(checkout?.with).toEqual({ "fetch-depth": 0, "persist-credentials": false });
		expect(steps.some(step => step.uses === "./.github/actions/bun-install")).toBe(true);
		expect(steps.some(step => step.uses === "./.github/actions/bazel-cache")).toBe(true);
		expect(script).toContain("ulimit -Sn 65536");
		expect(stepNamed("Build Linux x64 runner").env).toEqual({ OMP_BAZEL_RC: "${{ steps.bazel-cache.outputs.rc }}" });
	});

	it("derives an immutable UTC commit tag and stamps both the CLI and native package versions", () => {
		const stamp = stepNamed("Compute immutable release version").run ?? "";
		expect(stamp).toContain("TZ=UTC");
		expect(stamp).toContain("git show");
		expect(stamp).toContain("%Y%m%d%H%M");
		expect(stamp).toContain('SHA7="${GITHUB_SHA::7}"');
		expect(stamp).toContain('VERSION="19.8.4-int.${STAMP}.g${SHA7}"');
		expect(stamp).toContain('REL="v${VERSION}"');
		const stamping = stepNamed("Stamp runner and native package versions").run ?? "";
		expect(stamping).toContain("packages/utils/package.json");
		expect(stamping).toContain("packages/natives/package.json");
		expect(stamping).toContain("process.env.VERSION");
	});

	it("moves the build out of the source tree and probes it with isolated state", () => {
		const build = stepNamed("Build Linux x64 runner").run ?? "";
		expect(build).toContain('ASSET_DIR="$RUNNER_TEMP/ompweb-runner-release"');
		expect(build).toContain("mv packages/ompweb-runner/release/ompweb-omp-linux-x64");
		expect(build).toContain('"$ASSET_DIR/"');
		const probe = stepNamed("Probe runner and emit metadata");
		expect(probe.env).toEqual({
			HOME: "${{ runner.temp }}/ompweb-probe/home",
			XDG_DATA_HOME: "${{ runner.temp }}/ompweb-probe/data",
		});
		expect(probe.run).toContain('"$ASSET_DIR/ompweb-omp-linux-x64" --runner-info > "$ASSET_DIR/ompweb-omp.json"');
		expect(probe.run).toContain('"$ASSET_DIR/ompweb-omp-linux-x64" --smoke-test');
		expect(probe.run).toContain("cmp -s");
		expect(probe.run).toContain("exit 1");
	});

	it("publishes exactly three non-draft assets with a canonical SHA-256 manifest", () => {
		const checksum = stepNamed("Generate SHA-256 manifest").run ?? "";
		expect(checksum).toContain("sha256sum ompweb-omp-linux-x64 > ompweb-omp.sha256");
		expect(checksum).toContain("^[0-9a-f]{64}  ompweb-omp-linux-x64$");
		expect(checksum).toContain("sha256sum -c ompweb-omp.sha256");
		const publish = stepNamed("Create immutable GitHub Release");
		expect(publish.env).toEqual({ GH_TOKEN: "${{ github.token }}" });
		expect(publish.run).toContain('gh release create "$REL" --target "$GITHUB_SHA"');
		expect(Array.from(publish.run?.matchAll(/^[ \t]+("\$ASSET_DIR\/[^"]+")[ \t]*(?:\\)?$/gm) ?? [], match => match[1])).toEqual([
			'"$ASSET_DIR/ompweb-omp-linux-x64"',
			'"$ASSET_DIR/ompweb-omp.sha256"',
			'"$ASSET_DIR/ompweb-omp.json"',
		]);
		expect(publish.run).not.toContain("--draft");
		expect(script).not.toContain("GITHUB_TOKEN");
		expect(script).not.toMatch(/(?:npm|bun)\s+publish|npm\s+view|actions\/upload-artifact/);
		expect(script).not.toMatch(/gh release create[\s\S]*packages\/ompweb-runner\/release/);
	});

	it("orders stamping, build, probes, checksum verification, and publication", () => {
		const ordered = [
			"Compute immutable release version",
			"Stamp runner and native package versions",
			"Build Linux x64 runner",
			"Probe runner and emit metadata",
			"Generate SHA-256 manifest",
			"Create immutable GitHub Release",
		];
		expect(steps.map(step => step.name).filter(name => name !== undefined && ordered.includes(name))).toEqual(ordered);
	});
});

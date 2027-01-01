import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateLicenseNotices } from "./license-notices.mjs";

const tempDirs = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempRoot() {
  const dir = await mkdtemp(join(tmpdir(), "katcpt-licenses-test-"));
  tempDirs.push(dir);
  await writeFile(join(dir, "LICENSE"), "FAKE PROJECT APACHE LICENSE BODY\n");
  const manualDir = join(dir, "manual");
  await mkdir(manualDir, { recursive: true });
  await writeFile(
    join(manualDir, "Twemoji-MIT.txt"),
    "FAKE TWEMOJI MIT LICENSE BODY\n",
  );
  await writeFile(
    join(manualDir, "CC-BY-4.0.txt"),
    "FAKE CC BY 4.0 LEGALCODE BODY\n",
  );
  await writeFile(
    join(manualDir, "Pyodide-MPL-2.0.txt"),
    "FAKE PYODIDE MPL LICENSE BODY\n",
  );
  await writeFile(
    join(manualDir, "Extra.txt"),
    "FAKE EXTRA MANUAL NOTICE BODY\n",
  );
  return { rootDir: dir, manualLicenseDir: manualDir };
}

async function putPackage(rootDir, key, licenseName, licenseBody) {
  const dir = join(rootDir, key);
  await mkdir(dir, { recursive: true });
  if (licenseName) {
    await writeFile(join(dir, licenseName), licenseBody);
  }
  return dir;
}

describe("generateLicenseNotices", () => {
  it("includes production licenses and manual notices while excluding dev dependencies", async () => {
    const { rootDir, manualLicenseDir } = await makeTempRoot();
    await putPackage(
      rootDir,
      "node_modules/alpha",
      "LICENSE",
      "ALPHA PRODUCTION LICENSE TEXT",
    );
    await putPackage(
      rootDir,
      "node_modules/beta",
      "LICENCE.txt",
      "BETA BRITISH SPELLING LICENSE TEXT",
    );
    await putPackage(
      rootDir,
      "node_modules/dev-only",
      "LICENSE",
      "DEV ONLY LICENSE MUST NOT APPEAR",
    );
    await putPackage(
      rootDir,
      "node_modules/@fontsource-variable/geist",
      "LICENSE",
      "GEIST OFL LICENSE TEXT",
    );

    const result = await generateLicenseNotices({
      rootDir,
      manualLicenseDir,
      packageLock: {
        packages: {
          "": { version: "1.0.0" },
          "node_modules/alpha": { version: "1.2.3" },
          "node_modules/beta": { version: "2.0.0" },
          "node_modules/dev-only": { version: "9.9.9", dev: true },
          "node_modules/@fontsource-variable/geist": { version: "5.3.0" },
          "node_modules/no-license-pkg": { version: "0.1.0" },
          "node_modules/dir-license-pkg": { version: "0.2.0" },
        },
      },
    });

    expect(result.text).toContain("KatCPT Third-Party Notices");
    expect(result.text).toContain("FAKE PROJECT APACHE LICENSE BODY");
    expect(result.text).toContain("alpha@1.2.3");
    expect(result.text).toContain("ALPHA PRODUCTION LICENSE TEXT");
    expect(result.text).toContain("BETA BRITISH SPELLING LICENSE TEXT");
    expect(result.text).not.toContain("DEV ONLY LICENSE MUST NOT APPEAR");
    expect(result.text).not.toContain("dev-only@9.9.9");
    expect(result.text).toContain("GEIST OFL LICENSE TEXT");
    expect(result.text).toContain("FAKE TWEMOJI MIT LICENSE BODY");
    expect(result.text).toContain("FAKE CC BY 4.0 LEGALCODE BODY");
    expect(result.text).toContain("FAKE PYODIDE MPL LICENSE BODY");
    expect(result.text).toContain("FAKE EXTRA MANUAL NOTICE BODY");
    expect(result.text).toContain(
      "6d18029b4912af42d5e09a762c67d88f645adbfc6eb8555ab2580bb05689d80e",
    );
    expect(result.text).toContain(
      "https://github.com/soizo/twemoji-fonts/commit/4ffdcd035dca44547159548f91e3471924a6ac6a",
    );
    expect(result.missing).toContain("no-license-pkg@0.1.0");
    expect(result.missing).toEqual(
      expect.arrayContaining(["dir-license-pkg@0.2.0", "no-license-pkg@0.1.0"]),
    );
  });

  it("prefers SHA-256 and source URL from PROVENANCE.md over fallbacks", async () => {
    const { rootDir, manualLicenseDir } = await makeTempRoot();
    await mkdir(join(rootDir, "public", "twemoji"), { recursive: true });
    const sha = "a".repeat(64);
    const url =
      "https://github.com/soizo/twemoji-fonts/commit/0123456789abcdef0123456789abcdef01234567";
    await writeFile(
      join(rootDir, "public", "twemoji", "PROVENANCE.md"),
      `Source (<${url}>)\nSHA-256:\n  \`${sha}\`\n`,
      "utf8",
    );

    const result = await generateLicenseNotices({
      rootDir,
      manualLicenseDir,
      packageLock: { packages: {} },
    });

    expect(result.text).toContain(`Source build: ${url}`);
    expect(result.text).toContain(sha);
    expect(result.text).not.toContain(
      "6d18029b4912af42d5e09a762c67d88f645adbfc6eb8555ab2580bb05689d80e",
    );
  });

  it("does not treat a LICENSE directory as a file and reports it missing", async () => {
    const { rootDir, manualLicenseDir } = await makeTempRoot();
    await mkdir(join(rootDir, "node_modules/dirlic/LICENSE"), {
      recursive: true,
    });

    const result = await generateLicenseNotices({
      rootDir,
      manualLicenseDir,
      packageLock: {
        packages: {
          "node_modules/dirlic": { version: "3.0.0" },
        },
      },
    });

    expect(result.missing).toEqual(["dirlic@3.0.0"]);
    expect(result.text).toContain("Packages without a bundled license file");
  });

  it("deduplicates identical name@version entries and keeps distinct versions", async () => {
    const { rootDir, manualLicenseDir } = await makeTempRoot();
    await putPackage(
      rootDir,
      "node_modules/dup",
      "LICENSE",
      "DUP LICENSE BODY UNIQUE STRING",
    );
    await putPackage(
      rootDir,
      "node_modules/other/node_modules/dup",
      "LICENSE",
      "SECOND COPY LICENSE SHOULD NOT APPEAR",
    );
    await putPackage(
      rootDir,
      "node_modules/other2/node_modules/dup",
      "LICENSE",
      "SECOND VERSION DUP LICENSE BODY",
    );

    const result = await generateLicenseNotices({
      rootDir,
      manualLicenseDir,
      packageLock: {
        packages: {
          "node_modules/dup": { version: "1.0.0" },
          "node_modules/other/node_modules/dup": { version: "1.0.0" },
          "node_modules/other2/node_modules/dup": { version: "2.0.0" },
        },
      },
    });

    expect(result.text.split("dup@1.0.0").length - 1).toBe(1);
    expect(result.text).toContain("DUP LICENSE BODY UNIQUE STRING");
    expect(result.text).not.toContain("SECOND COPY LICENSE SHOULD NOT APPEAR");
    expect(result.text.split("dup@2.0.0").length - 1).toBe(1);
    expect(result.text).toContain("SECOND VERSION DUP LICENSE BODY");
    expect(result.missing).toEqual([]);
  });
});

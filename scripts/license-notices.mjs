/** Generate KatCPT third-party license notices from package-lock and manual texts. */

import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const LICENSE_CANDIDATES = [
  "license",
  "license.txt",
  "license.md",
  "licence",
  "licence.txt",
  "licence.md",
  "copying",
  "copying.txt",
  "copying.md",
];

const TWEMOJI_SOURCE_URL_FALLBACK =
  "https://github.com/soizo/twemoji-fonts/commit/4ffdcd035dca44547159548f91e3471924a6ac6a";
const TWEMOJI_SHA256_FALLBACK =
  "6d18029b4912af42d5e09a762c67d88f645adbfc6eb8555ab2580bb05689d80e";
const TWEMOJI_COMMIT = "b6b55fef1e8636b540a6d016a4729ca8cdf2e60b";

const RULE = "=".repeat(76);
const SUBRULE = "-".repeat(76);

const readTextIfFile = async (path) => {
  try {
    const info = await stat(path);
    return info.isFile() ? await readFile(path, "utf8") : null;
  } catch {
    return null;
  }
};

/** Find license files inside a package dir, case-insensitively, skipping directories named LICENSE.
 * Concatenates multiple matches so dual-licensed packages (e.g. LICENSE-MIT + LICENSE-APACHE) include both. */
async function readPackageLicense(packageDir) {
  let entries;
  try {
    entries = await readdir(packageDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const names = new Set(entries.map((entry) => entry.name));
  const ordered = [];
  for (const candidate of LICENSE_CANDIDATES) {
    for (const name of names) {
      if (name.toLowerCase() === candidate && !ordered.includes(name)) {
        ordered.push(name);
      }
    }
  }
  const extras = [...names]
    .filter(
      (name) =>
        !ordered.includes(name) &&
        /^(license|licence|copying)[-.]/i.test(name) &&
        !name.toLowerCase().endsWith(".mdx"),
    )
    .sort();
  ordered.push(...extras);

  const texts = [];
  for (const name of ordered) {
    const text = await readTextIfFile(join(packageDir, name));
    if (text !== null && text.trim() !== "") texts.push(text.trim());
  }
  return texts.length > 0 ? texts.join("\n\n") : null;
}

function packageNameFromKey(key, entry) {
  if (entry?.name) return entry.name;
  const parts = key.split("node_modules/");
  const last = parts[parts.length - 1];
  return last.replace(/\/$/, "");
}

function formatBlock(title, body) {
  return `${RULE}\n${title}\n${RULE}\n\n${body.trim()}\n`;
}

/** Read Twemoji SHA-256 and source URL from public/twemoji/PROVENANCE.md when available. */
async function readTwemojiProvenance(rootDir) {
  const provenance = await readTextIfFile(
    join(rootDir, "public", "twemoji", "PROVENANCE.md"),
  );
  const shaMatch = provenance?.match(/SHA-256:\s*\n?\s*`([0-9a-f]{64})`/i);
  const sourceMatch = provenance?.match(
    /<(https:\/\/github\.com\/soizo\/twemoji-fonts\/(?:releases\/tag|commit)\/[^>]+)>/,
  );
  return {
    sha256: shaMatch?.[1] ?? TWEMOJI_SHA256_FALLBACK,
    sourceUrl: sourceMatch?.[1] ?? TWEMOJI_SOURCE_URL_FALLBACK,
  };
}

export async function generateLicenseNotices({
  rootDir = DEFAULT_ROOT,
  packageLock,
  manualLicenseDir = join(rootDir, "public", "licenses"),
} = {}) {
  let lock = packageLock;
  if (typeof lock === "string") {
    lock = JSON.parse(await readFile(lock, "utf8"));
  } else if (!lock) {
    lock = JSON.parse(
      await readFile(join(rootDir, "package-lock.json"), "utf8"),
    );
  }

  // Group production package paths by name@version so nested duplicates of the
  // same version are emitted only once (and one broken path does not hide another).
  const candidatesById = new Map();
  for (const [key, entry] of Object.entries(lock?.packages ?? {})) {
    if (!key || !key.includes("node_modules/")) continue;
    if (!entry || entry.dev === true) continue;
    const name = packageNameFromKey(key, entry);
    const version = entry.version ?? "unknown";
    const id = `${name}@${version}`;
    const dir = join(rootDir, key);
    const list = candidatesById.get(id) ?? [];
    if (!list.includes(dir)) list.push(dir);
    candidatesById.set(id, list);
  }

  const npmBlocks = [];
  const missing = [];
  for (const id of [...candidatesById.keys()].sort()) {
    let licenseText = null;
    for (const dir of candidatesById.get(id)) {
      licenseText = await readPackageLicense(dir);
      if (licenseText !== null) break;
    }
    if (licenseText === null) {
      missing.push(id);
    } else {
      npmBlocks.push(formatBlock(id, licenseText));
    }
  }

  const twemoji = await readTwemojiProvenance(rootDir);
  const sections = [];

  sections.push(
    `${RULE}\nKatCPT Third-Party Notices\n${RULE}\n\n` +
      `KatCPT bundles third-party software, fonts and emoji artwork.\n` +
      `The full texts of their licenses and copyright notices are collected below.\n`,
  );

  const projectLicense =
    (await readTextIfFile(join(rootDir, "LICENSE"))) ??
    (await readTextIfFile(join(manualLicenseDir, "Apache-2.0.txt")));
  sections.push(
    formatBlock(
      "KatCPT (this application) — Apache License 2.0",
      `KatCPT is licensed under the Apache License, Version 2.0 (the "License").\n` +
        `You may not use this application except in compliance with the License.\n\n` +
        (projectLicense ??
          "Licensed under the Apache License, Version 2.0: http://www.apache.org/licenses/LICENSE-2.0"),
    ),
  );

  const manualFiles = new Set();
  try {
    for (const name of await readdir(manualLicenseDir)) {
      if (name.toLowerCase().endsWith(".txt")) manualFiles.add(name);
    }
  } catch {
    // Missing manual directory: fallbacks below still describe the licenses.
  }
  const readManual = async (fileName) => {
    const actual = [...manualFiles].find(
      (name) => name.toLowerCase() === fileName.toLowerCase(),
    );
    manualFiles.delete(actual ?? fileName);
    return actual ? await readTextIfFile(join(manualLicenseDir, actual)) : null;
  };

  const twemojiMit = await readManual("Twemoji-MIT.txt");
  const ccBy40 = await readManual("CC-BY-4.0.txt");

  const twemojiNotice = [
    `Twemoji Clean color emoji font (bundled as public/twemoji/TwemojiClean.woff2)`,
    ``,
    `1. Emoji artwork: Copyright Twitter, Inc. and contributors, licensed under`,
    `   Creative Commons Attribution 4.0 International (CC BY 4.0). The full CC BY 4.0`,
    `   legal code is reproduced below.`,
    `2. Upstream Twemoji code (jdecked/twemoji v17.0.3, commit ${TWEMOJI_COMMIT}):`,
    `   MIT License (Jason Sofonia & Justine De Caires; Copyright Twitter). Full MIT`,
    `   license text is reproduced below.`,
    `3. Font binary wrapper (TwemojiClean.woff2): built and distributed by the KatCPT`,
    `   project owner from https://github.com/soizo/twemoji-fonts. Although the build`,
    `   repository's build code is marked UNLICENSED upstream, the KatCPT project owner`,
    `   (who also owns and controls the "soizo" repository and build scripts) expressly`,
    `   authorizes redistribution of the bundled TwemojiClean.woff2 font binary wrapper`,
    `   together with this application. This wrapper is not unlicensed for KatCPT users:`,
    `   the emoji artwork remains under CC BY 4.0 (Twitter, Inc. and contributors) and`,
    `   upstream Twemoji code remains under MIT, and the binary wrapper is redistributed`,
    `   here with the project owner's explicit permission.`,
    ``,
    `Source build: ${twemoji.sourceUrl}`,
    `Upstream source: https://github.com/jdecked/twemoji (v17.0.3, commit ${TWEMOJI_COMMIT})`,
    `TwemojiClean.woff2 SHA-256: ${twemoji.sha256}`,
  ].join("\n");

  const twemojiLicenses = [
    twemojiMit
      ? formatBlock("Twemoji upstream code — MIT License", twemojiMit)
      : "",
    ccBy40
      ? formatBlock("Twemoji emoji artwork — CC BY 4.0", ccBy40)
      : "CC BY 4.0 legal code: https://creativecommons.org/licenses/by/4.0/legalcode.txt",
  ]
    .filter(Boolean)
    .join("\n");

  sections.push(
    formatBlock(
      "Twemoji Clean emoji font — attribution and wrapper notice",
      twemojiNotice,
    ) +
      "\n" +
      twemojiLicenses,
  );

  const geistText = await readTextIfFile(
    join(rootDir, "node_modules", "@fontsource-variable", "geist", "LICENSE"),
  );
  sections.push(
    formatBlock(
      "Geist font (@fontsource-variable/geist) — SIL Open Font License 1.1",
      geistText ??
        "Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font). Licensed under the SIL Open Font License, Version 1.1 (https://openfontlicense.org).",
    ),
  );

  const pyodideNodeLicense = await readTextIfFile(
    join(rootDir, "node_modules", "pyodide", "LICENSE"),
  );
  const pyodideManualLicense = await readManual("Pyodide-MPL-2.0.txt");
  sections.push(
    formatBlock(
      "Pyodide (Python runtime) — Mozilla Public License 2.0",
      `Pyodide (https://pyodide.org, https://github.com/pyodide/pyodide) is licensed under the\n` +
        `Mozilla Public License, Version 2.0 (MPL-2.0). Full license text follows.\n\n` +
        (pyodideNodeLicense ??
          pyodideManualLicense ??
          "Mozilla Public License 2.0: https://www.mozilla.org/MPL/2.0/"),
    ),
  );

  manualFiles.delete("Apache-2.0.txt");
  for (const extra of [...manualFiles].sort()) {
    const text = await readTextIfFile(join(manualLicenseDir, extra));
    if (text) sections.push(formatBlock(`Additional notice (${extra})`, text));
  }

  sections.push(
    npmBlocks.length > 0
      ? `${RULE}\nNPM runtime package licenses\n${RULE}\n\n` +
          npmBlocks.join("\n")
      : `${RULE}\nNPM runtime package licenses\n${RULE}\n\nNo runtime npm package licenses found.\n`,
  );

  if (missing.length > 0) {
    sections.push(
      `${RULE}\nPackages without a bundled license file\n${RULE}\n\n` +
        missing.map((id) => `- ${id}`).join("\n") +
        "\n",
    );
  }

  return {
    text: sections.join("\n").replace(/\n{4,}/g, "\n\n\n"),
    missing: missing.sort(),
  };
}

export async function buildNotices(rootDir = DEFAULT_ROOT) {
  const manualLicenseDir = join(rootDir, "public", "licenses");
  return generateLicenseNotices({ rootDir, manualLicenseDir });
}

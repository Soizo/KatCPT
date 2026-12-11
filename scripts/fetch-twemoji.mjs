/** Download the Twemoji SVG assets the app renders emoji with.
 *
 * Emoji are shown as inline Twemoji SVG images and must work fully offline, so
 * the whole pinned asset set is fetched once at install time into public/twemoji
 * (gitignored) and Vite copies it into the bundle — no runtime downloads. The
 * source is jdecked/twemoji, the maintained Twemoji fork, pinned to a release
 * tag whose archive carries the SVGs under assets/svg. A .version marker plus
 * the expected file count make re-runs a no-op once the set is present. */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const twemojiDir = join(root, "public", "twemoji");
const svgDir = join(twemojiDir, "svg");
const marker = join(twemojiDir, ".version");

/** Pinned jdecked/twemoji release; its archive holds assets/svg/*.svg. */
const VERSION = "17.0.3";
/** SVG count shipped by this exact tag; used for the skip and integrity check. */
const EXPECTED_COUNT = 4009;

const bases = [
  `https://github.com/jdecked/twemoji/archive/refs/tags/v${VERSION}.tar.gz`,
  `https://codeload.github.com/jdecked/twemoji/tar.gz/refs/tags/v${VERSION}`,
];

const countSvgs = async (dir) => {
  if (!existsSync(dir)) return 0;
  const names = await readdir(dir);
  return names.filter((name) => name.endsWith(".svg")).length;
};

// Idempotent: the pinned marker plus the full file count means nothing to do.
if (
  existsSync(marker) &&
  (await readFile(marker, "utf8")).trim() === VERSION &&
  (await countSvgs(svgDir)) === EXPECTED_COUNT
) {
  console.log(
    `Twemoji ${VERSION}: ${EXPECTED_COUNT} SVGs already present, skipping.`,
  );
  process.exit(0);
}

let bytes;
let failure = "no mirror answered";
for (const base of bases) {
  try {
    const response = await fetch(base);
    if (!response.ok) {
      failure = `${response.status} ${response.statusText}`;
      continue;
    }
    bytes = new Uint8Array(await response.arrayBuffer());
    break;
  } catch (cause) {
    failure = cause instanceof Error ? cause.message : String(cause);
  }
}
if (!bytes) {
  throw new Error(`Failed to download Twemoji ${VERSION}: ${failure}`);
}

// Stage inside public/ so the final rename into public/twemoji stays on one
// filesystem; extract just the SVGs, flattened, with bsdtar (present on macOS).
const staging = await mkdtemp(join(root, "public", ".twemoji-"));
try {
  const tarball = join(staging, "twemoji.tar.gz");
  await writeFile(tarball, bytes);
  const extracted = join(staging, "svg");
  await mkdir(extracted, { recursive: true });
  const result = spawnSync(
    "tar",
    [
      "-xzf",
      tarball,
      "-C",
      extracted,
      "--strip-components=3",
      "*/assets/svg/*.svg",
    ],
    { encoding: "utf8" },
  );
  if (result.error) {
    throw new Error(`Failed to run tar: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `tar extraction failed (exit ${result.status}): ${(result.stderr || "").trim()}`,
    );
  }

  const count = await countSvgs(extracted);
  if (count <= 3000) {
    throw new Error(
      `Twemoji ${VERSION}: expected >3000 SVGs, extracted ${count}`,
    );
  }
  if (count !== EXPECTED_COUNT) {
    throw new Error(
      `Twemoji ${VERSION}: expected ${EXPECTED_COUNT} SVGs, extracted ${count}`,
    );
  }
  // Spot-check the naming conventions the codepoint->filename converter relies
  // on: fe0f dropped for singles/keycaps, kept inside ZWJ sequences.
  for (const name of [
    "1f602.svg",
    "2764.svg",
    "31-20e3.svg",
    "1f468-200d-1f33e.svg",
    "2764-fe0f-200d-1f525.svg",
  ]) {
    if (!existsSync(join(extracted, name))) {
      throw new Error(
        `Twemoji ${VERSION}: expected asset missing after extract: ${name}`,
      );
    }
  }

  await rm(svgDir, { recursive: true, force: true });
  await mkdir(twemojiDir, { recursive: true });
  await rename(extracted, svgDir);
  await writeFile(marker, `${VERSION}\n`);
  console.log(
    `Twemoji ${VERSION}: ${count} SVGs ready (${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB archive).`,
  );
} finally {
  await rm(staging, { recursive: true, force: true });
}

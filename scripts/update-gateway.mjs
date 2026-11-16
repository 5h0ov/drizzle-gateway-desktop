const DRIZZLE_BINARY_REGEX = /drizzle-gateway-(\d+\.\d+\.\d+)-linux-x64/;
const WEB_ASSET_REGEX = /\.(svg|html|js|css)$/i;
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import {
  isStudioBundle,
  patchServerCode,
  patchStudioBundle,
} from "./lock-guard.mjs";

const rootDir = path.resolve(import.meta.dir, "..");
const assetsDir = path.join(rootDir, "assets");
const tempDir = path.join(rootDir, ".temp_update");

console.log("=== Drizzle Gateway Desktop Automated Builder (Windows) ===");

async function getLatestVersion() {
  try {
    const res = await fetch("https://gateway.drizzle.team/docs/binary");
    const text = await res.text();
    const match = text.match(DRIZZLE_BINARY_REGEX);
    if (match) {
      return match[1];
    }
  } catch (e) {
    console.warn("Could not reach docs for version check:", e.message);
  }
  return "1.6.0";
}

let targetVersion = process.argv[2];
if (!targetVersion || targetVersion === "latest") {
  targetVersion = await getLatestVersion();
  console.log(`Auto-detected latest Drizzle Gateway version: ${targetVersion}`);
} else {
  console.log(`Using requested Drizzle Gateway version: ${targetVersion}`);
}

const binaryPath = path.join(tempDir, `gateway-${targetVersion}`);
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}
if (!fs.existsSync(assetsDir)) {
  fs.mkdirSync(assetsDir, { recursive: true });
}

if (fs.existsSync(binaryPath)) {
  console.log(`Using cached ${binaryPath}`);
} else {
  const urls = [
    `https://pub-e240a4fd7085425baf4a7951e7611520.r2.dev/drizzle-gateway-${targetVersion}-linux-x64`,
    `https://gateway.drizzle.team/binaries/drizzle-gateway-${targetVersion}-linux-x64`,
  ];
  let downloaded = false;
  for (const url of urls) {
    console.log(`Attempting download from ${url}...`);
    try {
      execSync(`curl.exe -fLo "${binaryPath}" "${url}"`, { stdio: "inherit" });
      downloaded = true;
      break;
    } catch {
      console.log(`Failed downloading from ${url}, trying next source...`);
    }
  }
  if (!downloaded) {
    throw new Error(
      `Failed to download Drizzle Gateway binary for version ${targetVersion}`
    );
  }
}

console.log("Extracting Bun bundle...");
const buf = fs.readFileSync(binaryPath);

// Reads the standalone module graph Bun appends to compiled executables:
// [payload][offsets header][trailer]. The payload holds a table of modules, each a
// set of (offset, length) pointers into the payload for its name, contents, etc.
// Header and table entry sizes differ between Bun versions, so known layouts are
// tried in turn and the first one that yields valid /$bunfs/root/ names wins.
function readBunModuleGraph(binary) {
  const trailer = binary.lastIndexOf(Buffer.from("\n---- Bun! ----\n"));
  if (trailer === -1) {
    throw new Error("Bun trailer not found in binary!");
  }
  // Offsets header: byte_count (u64), modules (offset u32, length u32), entry_point_id (u32), ...
  for (const headerSize of [32, 24]) {
    const header = trailer - headerSize;
    const byteCount = Number(binary.readBigUInt64LE(header));
    const start = header - byteCount;
    const modulesOffset = binary.readUInt32LE(header + 8);
    const modulesLength = binary.readUInt32LE(header + 12);
    const entryPointId = binary.readUInt32LE(header + 16);
    if (start < 0 || modulesOffset + modulesLength > byteCount) {
      continue;
    }
    const readPointer = (at) => {
      const offset = binary.readUInt32LE(at);
      const length = binary.readUInt32LE(at + 4);
      if (offset + length > byteCount) {
        return null;
      }
      return binary.subarray(start + offset, start + offset + length);
    };
    // Each entry starts with name and contents pointers, followed by version-specific fields
    for (let entrySize = 24; entrySize <= 96; entrySize += 4) {
      if (modulesLength === 0 || modulesLength % entrySize !== 0) {
        continue;
      }
      const modules = [];
      for (
        let at = start + modulesOffset;
        at < start + modulesOffset + modulesLength;
        at += entrySize
      ) {
        const name = readPointer(at);
        const contents = readPointer(at + 8);
        if (!(name && contents)) {
          break;
        }
        modules.push({ name: name.toString("utf8"), contents });
      }
      if (
        modules.length === modulesLength / entrySize &&
        entryPointId < modules.length &&
        modules.every((m) => m.name.startsWith("/$bunfs/root/"))
      ) {
        return { entryPoint: modules[entryPointId], modules };
      }
    }
  }
  throw new Error("Could not parse the Bun module graph in this binary!");
}

const graph = readBunModuleGraph(buf);
let serverCode = graph.entryPoint.contents.toString("utf8");
const webAssets = graph.modules
  .map((m) => ({
    name: m.name.slice("/$bunfs/root/".length),
    contents: m.contents,
  }))
  .filter((m) => WEB_ASSET_REGEX.test(m.name));

console.log(`Found ${webAssets.length} embedded web assets:`);
for (const f of webAssets) {
  console.log(`  - ${f.name}`);
}

// Fail loudly instead of shipping a release with an empty UI
const emptyAsset = webAssets.find((f) => f.contents.length === 0);
if (webAssets.length === 0 || emptyAsset || !serverCode.startsWith("// @bun")) {
  throw new Error(
    `Extraction looks wrong (assets: ${webAssets.length}, empty: ${emptyAsset?.name ?? "none"}, server code starts with: ${JSON.stringify(serverCode.slice(0, 20))})`
  );
}

// Asset names are content-hashed, so drop files left over from the previous version
const currentAssets = new Set(webAssets.map((f) => f.name));
for (const existing of fs.readdirSync(assetsDir)) {
  if (!currentAssets.has(existing) && WEB_ASSET_REGEX.test(existing)) {
    fs.unlinkSync(path.join(assetsDir, existing));
    console.log(`Removed stale assets/${existing}`);
  }
}

// Upstream restores the theme with `saved || default || prefersDark ? "dark" : "light"`, so any
// saved value (even "light") starts in dark. Parenthesise the ternary so the saved choice wins.
const THEME_RESTORE_REGEX =
  /useState\(\(\)=>localStorage\.getItem\(([\w$]+)\)\|\|([\w$]+)\|\|(window\.matchMedia\("\(prefers-color-scheme: dark\)"\)\.matches\?"dark":"light")\)/;
function patchThemeRestore(code) {
  return code.replace(
    THEME_RESTORE_REGEX,
    "useState(()=>localStorage.getItem($1)||$2||($3))"
  );
}
let themeRestorePatched = 0;

let studioBundles = 0;
for (const file of webAssets) {
  let fileBuf = file.contents;

  if (file.name.endsWith(".js") && isStudioBundle(fileBuf.toString("utf8"))) {
    fileBuf = Buffer.from(patchStudioBundle(fileBuf.toString("utf8")), "utf8");
    studioBundles++;
    console.log(`Applied lock guard to ${file.name}`);
  }

  if (
    file.name.endsWith(".js") &&
    THEME_RESTORE_REGEX.test(fileBuf.toString("utf8"))
  ) {
    fileBuf = Buffer.from(patchThemeRestore(fileBuf.toString("utf8")), "utf8");
    themeRestorePatched++;
    console.log(`Applied theme restore fix to ${file.name}`);
  }

  const dest = path.join(assetsDir, file.name);
  fs.writeFileSync(dest, fileBuf);
  console.log(`Saved assets/${file.name} (${fileBuf.length} bytes)`);
}
if (studioBundles !== 1) {
  throw new Error(
    `Expected exactly 1 studio bundle to patch, found ${studioBundles}`
  );
}
if (themeRestorePatched !== 1) {
  throw new Error(
    `Expected the theme restore code in 1 bundle, found ${themeRestorePatched}; upstream changed it.`
  );
}

// Automatically generate app.ico from the binary's extracted SVG favicon
const svgAsset = webAssets.find((f) => f.name.endsWith(".svg"));
if (svgAsset) {
  const svgPath = path.join(assetsDir, svgAsset.name);
  console.log(
    `Generating application icon directly from extracted ${svgAsset.name}...`
  );
  try {
    const { Resvg } = await import("@resvg/resvg-js");
    const svgData = fs.readFileSync(svgPath);
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const pngList = sizes.map((size) => {
      const resvg = new Resvg(svgData, {
        fitTo: { mode: "width", value: size },
      });
      return { size, buffer: resvg.render().asPng() };
    });

    const header = Buffer.alloc(6);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(pngList.length, 4);

    let offset = 6 + 16 * pngList.length;
    const entries = [];
    for (const item of pngList) {
      const entry = Buffer.alloc(16);
      entry.writeUInt8(item.size >= 256 ? 0 : item.size, 0);
      entry.writeUInt8(item.size >= 256 ? 0 : item.size, 1);
      entry.writeUInt8(0, 2);
      entry.writeUInt8(0, 3);
      entry.writeUInt16LE(1, 4);
      entry.writeUInt16LE(32, 6);
      entry.writeUInt32LE(item.buffer.length, 8);
      entry.writeUInt32LE(offset, 12);
      entries.push(entry);
      offset += item.buffer.length;
    }

    const icoBuf = Buffer.concat([
      header,
      ...entries,
      ...pngList.map((i) => i.buffer),
    ]);
    const srcDir = path.join(rootDir, "src");
    fs.writeFileSync(path.join(srcDir, "app.ico"), icoBuf);
    fs.writeFileSync(path.join(srcDir, "app.rc"), '1 ICON "app.ico"\n');

    // Compile app.syso if windres is available
    try {
      execSync(
        `windres -O coff -o "${path.join(srcDir, "app.syso")}" "${path.join(srcDir, "app.rc")}"`,
        {
          cwd: srcDir,
          stdio: "ignore",
        }
      );
      console.log("Successfully compiled src/app.syso with windres.");
    } catch {
      console.log(
        "Note: windres not available in PATH; using existing src/app.syso if present."
      );
    }
    console.log("Updated application icon from upstream binary.");
  } catch (err) {
    console.warn("Could not generate icon from extracted SVG:", err.message);
  }
}

// Apply Windows polyfills & asset resolver to server.js
console.log("Applying Windows compatibility patches to server.js...");
const polyfill = `import * as __path from "node:path";
import * as __fsSync from "node:fs";
const __exeDir = typeof process !== "undefined" && process.execPath ? __path.dirname(process.execPath) : import.meta.dir;
function resolveAsset(name) {
  const inAssets = __path.join(__exeDir, "assets", name);
  if (__fsSync.existsSync(inAssets)) return inAssets;
  const inRoot = __path.join(__exeDir, name);
  if (__fsSync.existsSync(inRoot)) return inRoot;
  return __path.join(import.meta.dir, name);
}
`;

serverCode = serverCode.replace(
  /"(\/\$bunfs\/root\/)?([^"]+\.(svg|html|js|css))"/g,
  (match, prefix, p1) => {
    if (prefix) {
      return `resolveAsset("${p1}")`;
    }
    return match;
  }
);
serverCode = serverCode.replace(
  /import\.meta\.dir \+ "\/([^"]+)"/g,
  (_match, p1) => `resolveAsset("${p1}")`
);

serverCode = patchServerCode(serverCode);
console.log("Applied lock_timeout to Postgres connections");

// Upstream listens on every interface (0.0.0.0 in 1.6, :: in 1.8) with no login. The desktop
// app and the token-protected mobile proxy both connect via 127.0.0.1, so bind there only.
const LISTEN_HOST_REGEX = /var host = "(?:0\.0\.0\.0|::)";/g;
const listenHostMatches = serverCode.match(LISTEN_HOST_REGEX)?.length ?? 0;
if (listenHostMatches !== 1) {
  throw new Error(
    `Expected 1 server listen host to patch, found ${listenHostMatches}; upstream changed it.`
  );
}
serverCode = serverCode.replace(LISTEN_HOST_REGEX, 'var host = "127.0.0.1";');
console.log("Bound server to 127.0.0.1");

const patchedServerPath = path.join(tempDir, "server.js");
fs.writeFileSync(patchedServerPath, `${polyfill}\n${serverCode}`);
console.log("Saved patched server.js");

// Compile DrizzleGatewayServer.exe with Bun
console.log("Compiling DrizzleGatewayServer.exe with Bun...");
const serverExeOut = path.join(rootDir, "DrizzleGatewayServer.exe");
execSync(
  `bun build "${patchedServerPath}" --compile --outfile "${serverExeOut}"`,
  { stdio: "inherit" }
);

// Compile DrizzleGateway.exe with Go
// Stamp the build so the app can detect newer releases, including same-version rebuilds
const buildId = /^\d+$/.test(process.env.GITHUB_RUN_ID ?? "")
  ? process.env.GITHUB_RUN_ID
  : "";
const stampFlags = `-X main.buildVersion=${targetVersion} -X main.buildID=${buildId}`;

console.log("Compiling DrizzleGateway.exe with Go...");
execSync(
  `go build -ldflags="-H windowsgui -s -w ${stampFlags}" -o "${path.join(rootDir, "DrizzleGateway.exe")}" ./src`,
  {
    cwd: rootDir,
    stdio: "inherit",
  }
);

console.log(
  `\n Build complete for v${targetVersion}! Drizzle Gateway Desktop (Windows) ready.`
);

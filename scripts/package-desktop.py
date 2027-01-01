"""Build an allowlisted, deterministic Windows companion (Python 3, no extra packages).
No user configuration, vendor SDK, node_modules, package credentials or binaries are copied.
Release users fetch locked SDKs directly from npm via the graphical installer.
"""
import hashlib
import io
import posixpath
import json
import re
import stat
import struct
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WANTED = [
    "LICENSE", "package.json", "package-lock.json",
    "plugins/codex-im/.codex-plugin/plugin.json",
    "plugins/codex-im/runtime-lock.json",
    "plugins/codex-im/assets/codex-im-69ceac2d.png", "plugins/codex-im/assets/codex-im.svg",
] + [f"plugins/codex-im/src/{module}.mjs" for module in
     ("bridge cli codex config dot dot-callback dot-mcp dot-events files format group-files im-tools inbound interaction jobs mcp message-text net owner-request permissions replies typing uninstall "
      "qq-qr qq qq-files qq-groups runtime services setup tunnel version weixin-files weixin").split()] + [
    f"plugins/codex-im/desktop/{file}" for file in
    ("browse.mjs", "http.mjs", "server.mjs", "launch.mjs", "settings.mjs", "supervisor.mjs",
     "startup.mjs", "follow.mjs", "windows/Launch.vbs", "windows/RemoveLegacyShortcuts.vbs", "windows/Follow.cs",
     "ui/index.html", "ui/app.js", "ui/app.css")]
TOOLS = {
    "Install Codex IM.vbs": "packaging/windows/Install Codex IM.vbs",
    "setup/install.mjs": "packaging/windows/install.mjs",
    "Getting started.txt": "packaging/windows/Getting started.txt",
}

def read_safe(relative):
    p = ROOT / relative
    if not p.is_file() or p.resolve() != p or any(
        getattr(part.lstat(), "st_file_attributes", 0) & 0x400
        for part in [p, *p.parents] if part == ROOT or ROOT in part.parents
    ):
        raise ValueError(f"Missing or linked input: {relative}")
    data = p.read_bytes()
    return data if p.suffix == ".png" else data.replace(b"\r\n", b"\n")

def sha(data):
    return hashlib.sha256(data).hexdigest()

def archive(name, payload):
    folder = ROOT / "dist"
    folder.mkdir(exist_ok=True)
    output = folder / name
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for path, data in sorted(payload.items()):
            entry = zipfile.ZipInfo(path, date_time=(2024, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (stat.S_IFREG | 0o644) << 16
            z.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    raw = out.getvalue()
    output.write_bytes(raw)
    (folder / (output.name + ".sha256")).write_bytes((sha(raw) + "  " + output.name + "\n").encode())
    print(f"{output.name}: {len(payload)} files, {len(raw):,} bytes; SHA256 {sha(raw)}")

def main():
    payload = {f"app/{i}": read_safe(i) for i in WANTED}
    for n, b in list(payload.items()):
        if n.endswith((".mjs", ".js")):
            for ref in re.findall(r"""(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)["'](\.{1,2}/[^"']+)["']""", b.decode("utf8")):
                if posixpath.normpath(posixpath.join(posixpath.dirname(n), ref)) not in payload:
                    raise ValueError(f"Missing dependency: {n} -> {ref}")
    payload.update({target: read_safe(source) for target, source in TOOLS.items()})
    # Windows Script Host must recognize non-ASCII UI strings independent of system locale.
    for k, data in list(payload.items()):
        if k.lower().endswith(".vbs"):
            payload[k] = b"\xff\xfe" + data.decode("utf-8-sig").replace("\n", "\r\n").encode("utf-16le")
    png = payload["app/plugins/codex-im/assets/codex-im-69ceac2d.png"]
    width, height = struct.unpack(">II", png[16:24])
    assert 0 < width <= 256 and 0 < height <= 256
    # Keep the icon for links created by older releases. New packages do not create links.
    payload["app/Codex-IM-Current.ico"] = (struct.pack("<HHH", 0, 1, 1)
        + struct.pack("<BBBBHHII", width % 256, height % 256, 0, 0, 1, 32, len(png), 22) + png)
    version = json.loads(payload["app/package.json"])["version"]
    assert re.fullmatch(r"\d+\.\d+\.\d+", version)
    if version != json.loads(payload["app/plugins/codex-im/.codex-plugin/plugin.json"])["version"]:
        raise ValueError("Package/plugin version mismatch")
    manifest = {"product": "io.github.dawn2766.codex-im.desktop", "version": version,
                "files": {k[4:]: sha(v) for k, v in sorted(payload.items()) if k.startswith("app/")}}
    payload["setup/manifest.json"] = (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
    archive(f"Codex-IM-Desktop-{version}-Windows.zip", payload)
    market = {k[4:]: v for k, v in payload.items() if k.startswith("app/plugins/")}
    for name in ["LICENSE", ".agents/plugins/marketplace.json", "plugins/codex-im/.mcp.json",
                 "plugins/codex-im/assets/control-room.png", "plugins/codex-im/assets/settings.png",
                 "plugins/codex-im/skills/setup/SKILL.md", "plugins/codex-im/skills/codex-im/SKILL.md",
                 "plugins/codex-im/skills/setup/agents/openai.yaml", "plugins/codex-im/skills/codex-im/agents/openai.yaml"]:
        market[name] = read_safe(name)
    archive(f"Codex-IM-Marketplace-{version}.zip", market)

if __name__ == "__main__":
    main()

# SPDX-License-Identifier: Apache-2.0
"""Export the three approved LumaSync masters for the native shells."""
from functools import lru_cache
from importlib.util import find_spec
import io
import json
from pathlib import Path
import struct
import sys
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "App/web"
MASTERS = {"light": "lumasync.svg", "dark": "lumasync-dark.svg", "tinted": "lumasync-mono.svg"}
RES = ROOT / "App/android/res"
WINDOWS = (16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256)
MAC = (16, 32, 128, 256, 512)
SVG = "http://www.w3.org/2000/svg"
ET.register_namespace("", SVG)


def require_renderer():
    if find_spec("PIL") is None or find_spec("resvg_py") is None:
        raise SystemExit("Install icon tools with python3 -m pip install -r scripts/requirements-icons.txt")


def layers(style):
    doc = ET.parse(WEB / MASTERS[style]).getroot()
    return doc, {node.get("id"): node for node in doc.iter() if node.get("id")}


@lru_cache(maxsize=6)
def raster(style, full_bleed):
    # Linux and Android contract checks need only the standard library.
    import resvg_py
    from PIL import Image

    doc, ids = layers(style)
    if full_bleed:
        # Leave the silhouette to the OS, retaining the approved ground and shadow.
        doc.remove(ids["outer-rim"])
        tile = ids["tile"]
        del tile.attrib["clip-path"]
        tile.remove(tile[-1])
        tile[0].set("d", "M0 0H1024V1024H0Z")
    raw = resvg_py.svg_to_bytes(svg_string=ET.tostring(doc, encoding="unicode"),
                                width=1024, height=1024, skip_system_fonts=True)
    return Image.open(io.BytesIO(raw)).convert("RGBA")


def image(size, style, *, full_bleed=False, mac=False):
    from PIL import Image

    margin = round(size * .098) if mac else 0
    side = size - 2 * margin
    frame = raster(style, full_bleed).resize((side, side), Image.Resampling.LANCZOS)
    if full_bleed:
        if style == "tinted":
            return frame.convert("L").convert("RGB")
        return frame.convert("RGB")
    if not margin:
        return frame
    canvas = Image.new("RGBA", (size, size))
    canvas.paste(frame, (margin, margin))
    return canvas


def apple(catalog):
    require_renderer()
    iconset = catalog / "AppIcon.appiconset"
    iconset.mkdir(exist_ok=True, parents=True)
    info = {"info": {"author": "xcode", "version": 1}}
    images = []
    # Traditional Mac slots have no luminosity axis. Icon Composer supplies
    # native Mac appearances, with the icon set retained for older SDKs.
    composer = catalog.parent / "AppIcon.icon"
    (composer / "Assets").mkdir(parents=True, exist_ok=True)
    variants = []
    for style, name in (("light", "iOS.png"), ("dark", "Dark.png"), ("tinted", "Tinted.png")):
        item = {"idiom": "universal", "platform": "ios", "size": "1024x1024", "filename": name}
        if style != "light":
            item["appearances"] = [{"appearance": "luminosity", "value": style}]
        frame = image(1024, style, full_bleed=True)
        frame.save(iconset / name)
        images.append(item)
        frame.save(composer / "Assets" / f"{style}.png")
        variants.append({
            "name": style, "image-name": f"{style}.png",
            "opacity-specializations": [
                {"value": int(style == "light")},
                {"appearance": "dark", "value": int(style == "dark")},
                {"appearance": "tinted", "value": int(style == "tinted")},
            ],
        })
    (composer / "icon.json").write_text(json.dumps({
        "fill": {"solid": "srgb:1,1,1,1"},
        "groups": [{"layers": variants, "specular": False,
                    "translucency": {"enabled": False, "value": 0.5}}],
        "supported-platforms": {"squares": ["macOS"]},
    }), encoding="utf-8")
    for point in MAC:
        for scale in (1, 2):
            name = f"Mac-{point}@{scale}x.png"
            image(point * scale, "light", mac=True).save(iconset / name)
            images.append({"idiom": "mac", "size": f"{point}x{point}",
                           "scale": f"{scale}x", "filename": name})
    (catalog / "Contents.json").write_text(json.dumps(info), encoding="utf-8")
    (iconset / "Contents.json").write_text(json.dumps(dict(info, images=images)), encoding="utf-8")


def windows(path, style="light"):
    require_renderer()
    directory = bytearray(struct.pack("<HHH", 0, 1, len(WINDOWS)))
    data = bytearray()
    for size in WINDOWS:
        stream = io.BytesIO()
        image(size, style).save(stream, "PNG")
        png = stream.getvalue()
        offset = 6 + 16 * len(WINDOWS) + len(data)
        directory.extend(struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(png), offset))
        data.extend(png)
    path.write_bytes(directory + data)


def android():
    """Use unmasked vectors at all densities, including the API 33 themed layer."""
    for style, folder in (("light", "drawable"), ("dark", "drawable-night"), ("tinted", "drawable")):
        _, ids = layers(style)
        ring = ids["optical-ring"]
        arc = " ".join(path.get("d") for path in ring)
        core = ids["luminous-core"]
        x, y, r = (int(float(core.get(key))) for key in ("cx", "cy", "r"))
        disk = f"M{x-r} {y}a{r} {r} 0 1 0 {2*r} 0a{r} {r} 0 1 0 {-2*r} 0Z"
        mono = style == "tinted"
        if not mono:
            colors = [s.get("stop-color") for s in ids["bgGrad"]]
            yield RES / folder / "mark_background.xml", (
                '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">\n'
                f'    <gradient android:angle="270" android:startColor="{colors[0]}" '
                f'android:centerColor="{colors[1]}" android:endColor="{colors[2]}"/>\n</shape>\n'
            )
        targets = [("mark_mono", 1536, 108), ("ic_stat_lumasync", 768, 24)] if mono else [("mark", 1536, 108)]
        for name, viewport, dp in targets:
            inset = (viewport - 1024) // 2
            lines = [
                f'<!-- Generated from {MASTERS[style]} by scripts/icon.py. -->',
                '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
                '    xmlns:aapt="http://schemas.android.com/aapt"',
                f'    android:width="{dp}dp" android:height="{dp}dp"',
                f'    android:viewportWidth="{viewport}" android:viewportHeight="{viewport}">',
                f'    <group android:translateX="{inset}" android:translateY="{inset}">',
            ]
            for data, attr, gradient in ((arc, "strokeColor", "ringGrad"), (disk, "fillColor", "accentGrad")):
                stroke = (f' android:strokeWidth="{ring.get("stroke-width")}" android:strokeLineCap="round"'
                          if data == arc else "")
                start = f'        <path android:pathData="{data}"{stroke}'
                if mono:
                    # The launcher supplies color. Preserve the ring/core contrast in alpha.
                    alpha = ' android:strokeAlpha="0.65"' if data == arc and dp == 108 else ""
                    lines.append(f'{start} android:{attr}="#FFFFFF"{alpha}/>')
                else:
                    grad = ids[gradient]
                    lines.extend([
                        start + ">",
                        f'            <aapt:attr name="android:{attr}">',
                        f'                <gradient android:startX="{grad.get("x1")}" android:startY="{grad.get("y1")}"',
                        f'                    android:endX="{grad.get("x2")}" android:endY="{grad.get("y2")}"',
                        f'                    android:startColor="{grad[0].get("stop-color")}" '
                        f'android:endColor="{grad[-1].get("stop-color")}"/>',
                        '            </aapt:attr>',
                        '        </path>',
                    ])
            lines.extend(["    </group>", "</vector>", ""])
            yield RES / folder / f"{name}.xml", "\n".join(lines)


def check_android():
    for path, expected in android():
        if path.read_text(encoding="utf-8") != expected:
            raise SystemExit(f"Stale {path.name}. Run python3 scripts/icon.py --android")


if __name__ == "__main__":
    if sys.argv[1:] == ["--android"]:
        for destination, xml in android():
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(xml, encoding="utf-8")
    elif sys.argv[1:] == ["--check"]:
        check_android()
    elif not sys.argv[1:]:
        apple(ROOT / "App/apple/Generated/Assets.xcassets")
    else:
        raise SystemExit("Usage: python3 scripts/icon.py [--android | --check]")

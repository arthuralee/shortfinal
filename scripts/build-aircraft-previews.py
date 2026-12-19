"""Render workbench previews for the bundled aircraft.

Run npm ci first. Requires Python Playwright, Pillow, and Chromium
(`CHROMIUM_PATH` defaults to /usr/bin/chromium).
"""
import base64
import io
import json
import os
from pathlib import Path
import subprocess

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT = 640, 360
STATIC = ROOT / "public/models/previews"
SERVER = """
import { createServer } from 'vite';
import { discoverContent } from './vite.content.ts';
const server = await createServer({configFile:false, plugins:[discoverContent()], server:{host:'127.0.0.1',port:0}});
await server.listen();
console.log(server.resolvedUrls.local[0]);
"""


def catalog():
    rows = subprocess.check_output(
        ["node", "--input-type=module", "-e",
         "import {fleet} from './src/debug/fleet-catalog.ts'; console.log(JSON.stringify(fleet))"],
        cwd=ROOT,
    )
    return json.loads(rows)


def render(url, planes):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"),
            args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        page = browser.new_page(viewport={"width": WIDTH, "height": HEIGHT})
        page.goto(url + "graphics-credits.html")
        columns, frames = page.evaluate("""async ([width,height]) => {
          const { previewColumns, previewAngles, defaultTilt } = await import('/src/debug/aircraft-preview.ts');
          const { createAircraftInspector } = await import('/src/render/tower-3d.ts');
          const canvas = document.createElement('canvas');
          Object.assign(canvas.style,{width:width+'px',height:height+'px'});
          document.body.replaceChildren(canvas);
          const inspector = createAircraftInspector(canvas,{studio:true});
          if (!inspector.ready) throw Error('Chromium could not initialize WebGL.');
          await inspector.environment;
          window.captureAircraft = async plane => {
            if (!await inspector.show(plane)) throw Error('Could not load ' + plane.key);
            return Array.from({length:previewAngles+1}, (_,i) => {
              if (i===previewAngles) inspector.orbit(Math.PI/2,1.48);
              else inspector.orbit(2*Math.PI*i/previewAngles,defaultTilt);
              return canvas.toDataURL('image/png').split(',')[1];
            });
          };
          return [previewColumns,previewAngles+1];
        }""", [WIDTH, HEIGHT])
        for plane in planes:
            sheet = Image.new("RGBA", (WIDTH * columns, HEIGHT * ((frames + columns - 1) // columns)))
            for i, data in enumerate(page.evaluate("plane => captureAircraft(plane)", plane)):
                with Image.open(io.BytesIO(base64.b64decode(data))) as frame:
                    if frame.size != (WIDTH, HEIGHT) or not frame.getbbox():
                        raise ValueError(f"Unexpected frame {i} for {plane['key']}")
                    sheet.paste(frame, (WIDTH * (i % columns), HEIGHT * (i // columns)))
            path = STATIC / (plane["key"] + ".webp")
            sheet.save(path, "WEBP", quality=86, method=2)
            print(f"{path.name} · {path.stat().st_size // 1024} KiB", flush=True)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--missing", action="store_true", help="render only missing preview files")
    args = parser.parse_args()
    STATIC.mkdir(parents=True, exist_ok=True)
    planes = catalog()
    if args.missing:
        planes = [plane for plane in planes if not (STATIC / (plane["key"] + ".webp")).exists()]
    if planes:
        with subprocess.Popen(
            ["node", "--input-type=module", "-e", SERVER],
            cwd=ROOT,
            stdout=subprocess.PIPE,
            text=True,
        ) as server:
            try:
                url = server.stdout.readline().strip()
                if not url.startswith("http://127.0.0.1:"):
                    raise RuntimeError("Vite did not provide a loopback server.")
                render(url, planes)
            finally:
                server.terminate()

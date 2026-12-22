"""Switches the whole site between its two looks, and writes the page of every
region that shared waypoints link to (uri/waypoints/<realm>/<q>_<r>/).

    python _tools/theme.py christmas
    python _tools/theme.py default

Also run it (with the look in use) after changing uri/waypoints/index.html or
uri/regions.json: the region pages are copies of that page with their own preview.
The preview pictures come from _tools/previews.py."""
import html, json, re, shutil, sys
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent
PAGES = ['404.html', 'index.html', 'install/index.html', 'theme/index.html', 'sound/index.html', 'uri/index.html', 'uri/waypoints/index.html']
CHRISTMAS_CSS = 'christmas.css?v=10'
ICON = {'default': 'favicon.svg', 'christmas': 'logo-christmas.svg?v=3'}
COLOUR = {'default': '#e3c170', 'christmas': '#cf3a34'}
HELLO = {'default': '', 'christmas': 'Merry Christmas! '}   # starts the home page's link preview only
# page: look: (picture, its description)
PICTURE = {
    'index.html': {
        'default': ('og.png?v=2', 'asciiwraps in gold pixel letters next to its logo, with the tagline underneath'),
        'christmas': ('og-christmas.png', 'asciiwraps in snow-capped gold pixel letters next to its logo in a Santa hat, with the tagline underneath')},
    'install/index.html': {
        'default': ('og.png?v=2', 'asciiwraps in gold pixel letters next to its logo, with the tagline underneath'),
        'christmas': ('og-christmas.png', 'asciiwraps in snow-capped gold pixel letters next to its logo in a Santa hat, with the tagline underneath')},
    'uri/waypoints/index.html': {
        'default': ('og-waypoint.png', 'A gold waypoint marker standing in a green pixel landscape, with the words Shared waypoint'),
        'christmas': ('og-waypoint-christmas.png', 'A gold waypoint marker standing in a snowy pixel landscape, with the words Shared waypoint')},
}
REALMS = {'eu': 'Europe', 'na': 'North America', 'ap': 'Asia Pacific'}
SET = {'default': 'map', 'christmas': 'globe'}

def replace(text, pattern, new):
    text, n = re.subn(pattern, lambda m: new, text)
    if n != 1: raise SystemExit(f'expected one match, found {n}: {pattern}')
    return text
def meta(text, name, value):
    kind = 'property' if name.startswith('og:') else 'name'
    return replace(text, f'<meta {kind}="{name}" content="[^"]*">', f'<meta {kind}="{name}" content="{html.escape(value)}">')
def content(text, name):
    return html.unescape(re.search(f'<meta (?:property|name)="{name}" content="([^"]*)">', text)[1])

def dress(page, look):
    text = (SITE / page).read_text('utf-8')
    text = re.sub(r'<link rel="stylesheet" href="[^"]*christmas\.css[^"]*">\n', '', text)
    if look == 'christmas':
        last = list(re.finditer(r'<link rel="stylesheet" href="([^"]*)[^"/]+">\n', text))
        up = re.search(r'<link rel="stylesheet" href="([^"]*?)style\.css', text)[1]
        text = text[:last[-1].end()] + f'<link rel="stylesheet" href="{up}{CHRISTMAS_CSS}">\n' + text[last[-1].end():]
    text, n = re.subn(r'(<link rel="icon" href="(?:\.\./|/)*)[^"/]+"', lambda m: f'{m[1]}{ICON[look]}"', text)
    if n != 1: raise SystemExit(f'{page}: no icon line')
    if page in PICTURE:
        picture, alt = PICTURE[page][look]
        text = meta(text, 'theme-color', COLOUR[look])
        text = meta(text, 'og:image', 'https://asciiwraps.com/' + picture)
        text = meta(text, 'og:image:alt', alt)
        text = meta(text, 'og:description', (HELLO[look] if page == 'index.html' else '') + content(text, 'og:description').removeprefix(HELLO['christmas']))
    (SITE / page).write_text(text, 'utf-8', newline='\n')

def region_pages(look):
    base = (SITE / 'uri/waypoints/index.html').read_text('utf-8').replace('"../../', '"/')
    pictures = json.loads((SITE / f'uri/previews/{SET[look]}/index.json').read_text('utf-8'))
    regions = json.loads((SITE / 'uri/regions.json').read_text('utf-8'))['regions']
    for realm, realm_name in REALMS.items():
        shutil.rmtree(SITE / 'uri/waypoints' / realm, ignore_errors=True)
        for q, r, name in regions:
            place = ('the ' if re.search(r' (Sea|Deep)$', name) else '') + name
            text = meta(base, 'og:title', f'Someone shared a waypoint in {place}!')
            text = meta(text, 'og:description', f'This spot is in the {realm_name} realm. Open it to see it on the map and add it to your game.')
            text = meta(text, 'og:image', f'https://asciiwraps.com/uri/previews/{SET[look]}/{pictures[f"{q}_{r}"]}')
            text = meta(text, 'og:image:alt', f'{name} inside a snow globe' if look == 'christmas' else f'{name} outlined on the world map')
            folder = SITE / 'uri/waypoints' / realm / f'{q}_{r}'; folder.mkdir(parents=True)
            (folder / 'index.html').write_text(text, 'utf-8', newline='\n')
    return len(regions) * len(REALMS)

if __name__ == '__main__':
    if len(sys.argv) != 2 or sys.argv[1] not in SET: raise SystemExit(__doc__)
    for p in PAGES: dress(p, sys.argv[1])
    print(f'{sys.argv[1]}: {len(PAGES)} pages and {region_pages(sys.argv[1])} region pages')

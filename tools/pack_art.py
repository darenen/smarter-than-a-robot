"""Pack the pictures of the three Procgen games into one sheet each.

    python tools/pack_art.py <folder with procgen's asset PNGs>

The PNGs are from procgen/data/assets/ in https://github.com/openai/procgen
(misc_assets, water_backgrounds and space_backgrounds; all CC0). Writes
public/other/<game>.png and <game>.json: {name: [x, y, width, height]}.
"""
import json, os, sys
from PIL import Image

SRC, OUT = sys.argv[1], os.path.join(os.path.dirname(__file__), '..', 'public', 'other')
n = lambda name, files: {f'{name}{i}': f for i, f in enumerate(files)}
SHEETS = {
    'bigfish': {'you': 'fishTile_072', **n('fish', ['fishTile_074', 'fishTile_078', 'fishTile_080']), 'water': 'water1'},
    'starpilot': {
        'you': 'playerShip2_blue', 'shot': 'towerDefense_tile295', 'shot2': 'towerDefense_tile296', 'shot3': 'towerDefense_tile297',
        **n('ship', [f'spaceShips_00{i}' for i in range(1, 8)]),
        **n('meteor', [f'spaceMeteors_00{i}' for i in range(1, 5)] + [f'meteorGrey_big{i}' for i in range(1, 5)]),
        **n('cloud', [f'spaceEffect{i}' for i in range(1, 10)]), **n('turret', ['spaceStation_018', 'spaceStation_019']),
        **n('finish', [f'spaceRockets_00{i}' for i in range(1, 5)]), **n('boom', [f'explosion{i}' for i in range(1, 6)]), 'space': 'spacebg',
    },
    'chaser': {
        'you': 'enemyFloating_1b', **n('bug', ['enemyFlying_1', 'enemyFlying_2', 'enemyFlying_3']),
        'crystal': 'yellowCrystal', 'weak': 'enemyWalking_1b', 'egg': 'enemySpikey_1b', 'wall': 'tileStone_slope',
    },
}
BIG = {'water': 342, 'space': 272, 'finish0': 280, 'finish1': 280, 'finish2': 280, 'finish3': 280}
os.makedirs(OUT, exist_ok=True)
for game, names in SHEETS.items():
    pics = {}
    for name, f in names.items():
        im = Image.open(os.path.join(SRC, f + '.png')).convert('RGBA')
        im.thumbnail((BIG.get(name, 128),) * 2, Image.LANCZOS)
        pics[name] = im
    x = y = row = width = 0
    at = {}
    for name, im in sorted(pics.items(), key=lambda p: -p[1].height):  # tallest first, in rows, 2 px apart
        if x + im.width > 700:
            x, y, row = 0, y + row + 2, 0
        at[name] = [x, y, im.width, im.height]
        x, row, width = x + im.width + 2, max(row, im.height), max(width, x + im.width)
    sheet = Image.new('RGBA', (width, y + row))
    for name, im in pics.items():
        sheet.paste(im, tuple(at[name][:2]))
    sheet.save(os.path.join(OUT, game + '.png'), optimize=True)
    json.dump(at, open(os.path.join(OUT, game + '.json'), 'w'), separators=(',', ':'))
    print(game, sheet.size, len(at))

"""Contrast audit.

Run:  python3 scripts/audit-contrast.py [app-dir]      (default: the PDH app, ".")

Resolves Tailwind colour classes against the real token values an app sees
(UI's defaults in packages/ui/src/styles.css, overridden by the app's own
app/globals.css, under the profile's brand.theme, which the root layout writes
over both; derived tokens are computed from var() and color-mix() as the
browser does) and checks every text/background pair that co-occurs on an
element, at the AA threshold for the text size it is used at.

KNOWN BLIND SPOT: a translucent background composites over a parent this cannot
see, so `bg-primary/10` has no knowable colour here. Those are counted and
skipped rather than guessed; treating them as solid produced nonsense like
white text on bg-white/15 failing at 1.0:1. They still need an eye.

It found four real failures on first run, all of which had shipped: a badge at
1.1:1 that was light-on-light, placeholders at 2.4:1, the brand cyan as text on
white at 2.9:1, and a muted grey that passed on white and failed on the surface
it was actually used on.
"""
import json, os, re, subprocess, sys

APP = sys.argv[1] if len(sys.argv) > 1 else "."

# 1. Token table: UI's defaults, then the app's own, then the profile's theme
DECL = re.compile(r'--color-([a-z0-9-]+)\s*:\s*([^;{}]+);')
RAW = {}
for sheet in ("packages/ui/src/styles.css", os.path.join(APP, "app/globals.css")):
    css = re.sub(r'/\*.*?\*/', '', open(sheet).read(), flags=re.S)
    RAW.update((name, value.strip()) for name, value in DECL.findall(css))

# The profile is TypeScript: ask it, through the module the layout renders it with.
THEME_DUMP = (
    "const { profile } = await import(%s);"
    "const { brandThemeTokens } = await import('@sdmx-surfer/core/internal/deployment/brand-tokens');"
    "console.log(JSON.stringify(brandThemeTokens(profile.brand.theme)));"
) % json.dumps(os.path.abspath(os.path.join(APP, "surfer.config.ts")))
theme = subprocess.run([os.path.join("node_modules", ".bin", "tsx"), "--input-type=module", "--eval", THEME_DUMP],
                       capture_output=True, text=True, check=True).stdout.strip().splitlines()[-1]
RAW.update((token[len("--color-"):], value) for token, value in json.loads(theme))
NAMED = {"white": "#ffffff", "black": "#000000", "transparent": None}

def srgb_to_oklab(h):
    c = [int(h.lstrip("#")[i:i+2],16)/255 for i in (0,2,4)]
    r, g, b = [x/12.92 if x <= .04045 else ((x+.055)/1.055)**2.4 for x in c]
    l = (.4122214708*r + .5363325363*g + .0514459929*b) ** (1/3)
    m = (.2119034982*r + .6806995451*g + .1073969566*b) ** (1/3)
    s = (.0883024619*r + .2817188376*g + .6299787005*b) ** (1/3)
    return (.2104542553*l + .7936177850*m - .0040720468*s,
            1.9779984951*l - 2.4285922050*m + .4505937099*s,
            .0259040371*l + .7827717662*m - .8086757660*s)
def oklab_to_srgb(L, a, b):
    l = (L + .3963377774*a + .2158037573*b) ** 3
    m = (L - .1055613458*a - .0638541728*b) ** 3
    s = (L - .0894841775*a - 1.2914855480*b) ** 3
    rgb = (4.0767416621*l - 3.3077115913*m + .2309699292*s,
           -1.2684380046*l + 2.6097574011*m - .3413193965*s,
           -.0041960863*l - .7034186147*m + 1.7076147010*s)
    enc = [12.92*x if x <= .0031308 else 1.055*x**(1/2.4) - .055 for x in (max(0., min(1., x)) for x in rgb)]
    return "#%02x%02x%02x" % tuple(round(x*255) for x in enc)

def split_args(body):
    """Top-level comma-separated arguments of a CSS function body."""
    args, depth, start = [], 0, 0
    for i, ch in enumerate(body):
        depth += (ch == "(") - (ch == ")")
        if ch == "," and depth == 0:
            args.append(body[start:i].strip()); start = i + 1
    return args + [body[start:].strip()]

def evaluate(value, seen=()):
    """A token value as #rrggbb: a hex, a named colour, var() or color-mix(in oklab, ...)."""
    value = value.strip().lower()
    if re.fullmatch(r'#[0-9a-f]{6}', value): return value
    if re.fullmatch(r'#[0-9a-f]{3}', value): return "#" + "".join(ch*2 for ch in value[1:])
    if value in NAMED: return NAMED[value]
    m = re.fullmatch(r'var\(--color-([a-z0-9-]+)\)', value)
    if m: return resolve(m.group(1), seen)
    m = re.fullmatch(r'color-mix\(in oklab,(.*)\)', value, flags=re.S)
    if m:
        parts = []
        for arg in split_args(m.group(1)):
            pm = re.fullmatch(r'(.*?)\s+(\d+(?:\.\d+)?)%', arg, flags=re.S)
            parts.append((evaluate(pm.group(1) if pm else arg, seen), float(pm.group(2))/100 if pm else None))
        (a, pa), (b, pb) = parts
        if not a or not b: return None
        pa = pa if pa is not None else (1 - pb if pb is not None else .5)
        A, B = srgb_to_oklab(a), srgb_to_oklab(b)
        return oklab_to_srgb(*[A[i]*pa + B[i]*(1-pa) for i in range(3)])
    return None

def resolve(name, seen=()):
    if name in NAMED: return NAMED[name]
    if name not in RAW or name in seen: return None
    return evaluate(RAW[name], seen + (name,))

def lum(h):
    h = h.lstrip("#"); c = [int(h[i:i+2],16)/255 for i in (0,2,4)]
    c = [(x/12.92 if x <= .03928 else ((x+.055)/1.055)**2.4) for x in c]
    return .2126*c[0] + .7152*c[1] + .0722*c[2]
def ratio(a, b):
    la, lb = lum(a), lum(b); return (max(la,lb)+.05)/(min(la,lb)+.05)
def blend(bg, fg, a):
    b = [int(bg.lstrip('#')[i:i+2],16) for i in (0,2,4)]
    f = [int(fg.lstrip('#')[i:i+2],16) for i in (0,2,4)]
    return "#%02x%02x%02x" % tuple(round(b[i]*(1-a)+f[i]*a) for i in range(3))

# 2. Every className string the app renders: its own app/, UI and the plugins
SOURCES = [os.path.join(APP, "app/"), "packages/ui/src/", "packages/country-snapshots/src/"]
files = subprocess.run(["grep","-rl","className",*SOURCES,"--include=*.tsx"],
                       capture_output=True, text=True).stdout.split()
CLS = re.compile(r'className=(?:"([^"]*)"|\{`([^`]*)`\}|\{"([^"]*)"\})')
TEXT = re.compile(r'\btext-([a-z][a-z0-9-]*)(?:/(\d+))?\b')
BG   = re.compile(r'\bbg-([a-z][a-z0-9-]*)(?:/(\d+))?\b')
SIZE = re.compile(r'\btext-(xs|sm|base|lg|xl|\dxl)\b')
BOLD = re.compile(r'\bfont-(bold|extrabold|black|semibold)\b')

issues, checked, unknown = [], 0, []
for f in files:
    src = open(f).read()
    for m in CLS.finditer(src):
        cls = m.group(1) or m.group(2) or m.group(3) or ""
        # Colours pair within one state: a hover: or disabled: colour replaces
        # the base one of its kind in that state and never meets the base
        # colour of the other kind it was written to replace.
        by_state = {}
        for token in cls.split():
            state, _, util = token.rpartition(":")
            entry = by_state.setdefault(state, ([], []))
            if TEXT.fullmatch(util) and not SIZE.fullmatch(util):
                entry[0].append(TEXT.fullmatch(util).groups())
            elif BG.fullmatch(util):
                entry[1].append(BG.fullmatch(util).groups())
        base_t, base_b = by_state.get("", ([], []))
        pairs = set()
        for state, (st, sb) in by_state.items():
            for t in st or base_t:
                for bb in sb or base_b:
                    pairs.add((t, bb))
        for (tname, top), (bname, bop) in sorted(pairs, key=str):
            fg, bg = resolve(tname), resolve(bname)
            if not fg or not bg: continue
            # A translucent background composites over a parent this script
            # cannot see, so its real colour is unknown. Counting it as
            # solid produced nonsense like white text on bg-white/15 at
            # 1.0:1. Skipped rather than guessed; these need an eye.
            if bop:
                unknown.append((f, tname, bname + "/" + bop)); continue
            checked += 1
            eff_fg = blend(bg, fg, int(top)/100) if top else fg
            r = ratio(eff_fg, bg)
            large = bool(BOLD.search(cls)) and bool(SIZE.search(cls)) \
                    or re.search(r'\btext-([2-9]xl)\b', cls)
            need = 3.0 if large else 4.5
            if r < need:
                line = src[:m.start()].count("\n") + 1
                issues.append((r, need, f, line, tname + ("/"+top if top else ""),
                               bname + ("/"+bop if bop else "")))

issues.sort()
print("solid pairs checked: %d   below threshold: %d" % (checked, len(issues)))
print("translucent backgrounds skipped (parent unknown): %d\n" % len(unknown))
seen = set()
for r, need, f, line, t, b in issues:
    k = (t, b)
    if k in seen: continue
    seen.add(k)
    print("  %5.2f:1 (need %.1f)  text-%-28s on bg-%-24s %s:%d" % (r, need, t, b, f, line))

# The exit code is the verdict, for CI: a pair below threshold fails, and so
# does a run that checked nothing (a moved stylesheet or source folder), which
# would otherwise pass while proving nothing.
if checked == 0:
    print("no solid pairs checked: the token files or the sources were not found")
    sys.exit(1)
sys.exit(1 if issues else 0)

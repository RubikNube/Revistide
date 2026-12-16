"""Build self-contained Revistide packages from trusted copies of UsaQuiz and BayernQuiz in adjacent directories."""
from pathlib import Path
import json, subprocess, zipfile, urllib.parse
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[2]
out = root/'server/data/packages'
out.mkdir(exist_ok=True)

def write(path, manifest, svg, files):
    files['manifest.json'] = json.dumps(manifest, ensure_ascii=False, indent=2).encode()
    files['map.svg'] = ET.tostring(svg)
    with zipfile.ZipFile(path, 'w') as z:
        for name, data in sorted(files.items()):
            z.writestr(zipfile.ZipInfo(name), data, zipfile.ZIP_DEFLATED)

def convert(usa):
    src = root.parent/('UsaQuiz' if usa else 'BayernQuiz')
    if usa:
        js = (src/'src/app.js').read_text()
        script = js[:js.index('const els =')] + js[js.index('function landmarkMapPoint'):js.index('function renderLandmarkMarkers')] + """
        const layers={state:STATES, river:RIVERS, mountain:MOUNTAINS, landmark:LANDMARKS, natural:NATURAL_LANDMARKS, famous:FAMOUS_PLACES};
        for(const list of [LANDMARKS,NATURAL_LANDMARKS,FAMOUS_PLACES]) for(const item of list) Object.assign(item,landmarkMapPoint(item));
        console.log(JSON.stringify([layers,[]]))"""
        html = (src/'src/index.html').read_text().split('<svg id="usMap"')[1].split('</svg>')[0]
        original = ET.fromstring('<svg'+html.replace('sodipodi:', '')+'</svg>')
    else:
        script = 'import {MAP_TOPICS,OTHER_CITIES} from "./src/game.js";console.log(JSON.stringify([MAP_TOPICS,OTHER_CITIES]))'
        original = ET.parse(src/'src/regions.svg').getroot()
    data, cities = json.loads(subprocess.check_output(['node','--input-type=module','-e',script],cwd=src))
    svg = ET.Element('svg',viewBox=original.get('viewBox'),xmlns='http://www.w3.org/2000/svg')
    labels = dict(state='Bundesstaaten',river='Flüsse',mountain='Gebirge',landmark='Historische Wahrzeichen',natural='Naturdenkmäler',famous='Berühmte Orte',map='Regierungsbezirke',city='Städte',lake='Seen',nature='Naturschutzgebiete',sight='Sehenswürdigkeiten')
    folders = dict(landmark='landmarks',natural='natural-landmarks',famous='famous-places',city='cities',lake='lakes',nature='nature-reserves',sight='sights',mountain='mountains')
    title = 'USA' if usa else 'Bayern'
    files = {}
    credits = [src/'README.md',src/'LICENSE',*sorted(src.glob('assets/*/ATTRIBUTION.md'))]
    manifest = dict(schema_version=1,id=title.lower(),title=title,layers=[],modes=[],credits='\n\n'.join(str(p.relative_to(src))+'\n'+p.read_text() for p in credits))
    modes = manifest['modes']
    for topic,rows in data.items():
        kind = 'area' if topic in ['state','map','lake'] else 'line' if topic in ['river','mountain'] else 'point'
        items = []
        manifest['layers'].append(dict(id=topic,label=labels[topic],kind=kind,items=items))
        modes.append(dict(id=topic,label=labels[topic],layer=topic,format='map',prompt='Wo liegt {name}?'))
        for r in rows:
            code = r['code']
            uid = topic+'-'+code
            el = original.find(f".//*[@id='{code}']" if topic in ['map','state'] else f".//*[@data-{topic}='{code}']")
            if kind == 'point':
                dot = None if usa else el.find('{*}circle')
                x,y = (r['x'],r['y']) if usa else (dot.get('cx'),dot.get('cy'))
                ET.SubElement(svg,'circle',id=uid,cx=str(x),cy=str(y))
            else:
                paths = [el] if el.get('d') else [p for p in el if p.get('d') and 'hit' not in p.get('class','')]
                assert paths,uid
                ET.SubElement(svg,'path',id=uid,d=' '.join(p.get('d') for p in paths))
            desc = [r.get(k) for k in ['location','region','state','fact','peak']]
            for key,unit in [('lengthKm','km in Bayern'),('lengthMiles','mi'),('areaKm2','km²'),('peakFeet','ft'),('peakMeters','m')]:
                if key in r: desc.append(f'{r[key]} {unit}')
            wiki = urllib.parse.quote(r.get('wikipediaTitle',r['name']).replace(' ','_'))
            item = dict(id=uid,name=r['name'],description=' · '.join(filter(None,desc)),wikipedia_url='https://'+('en' if usa else 'de')+'.wikipedia.org/wiki/'+wiki)
            items.append(item)
            if topic in ['map','state']:
                item['answer']=r.get('capital') or r['seat']
                if cities:
                    item['groups']=[[o['seat'] for o in rows if o!=r]]+[[o['seat'] for o in cities if (o['regionCode']==code)==local] for local in [True,False]]
                else:
                    item['image']=uid+'.png'
                    files[item['image']]=subprocess.check_output(['rsvg-convert','-w','480',src/f'assets/flags/{code}.svg'])
            elif topic in folders:
                for p in sorted((src/'assets'/folders[topic]).glob(code+'.*')):
                    if p.suffix in ['.jpg','.png','.webp']:
                        item['image']=uid+p.suffix
                        files[item['image']]=p.read_bytes()
        print(title, topic,len(items),sum('image' in i for i in items))
    modes.append(dict(id='capital' if usa else 'seat',label='Hauptstädte' if usa else 'Regierungssitze',layer=next(iter(data)),format='text',prompt='Welche Hauptstadt gehört zu {name}?' if usa else 'Wo ist der Regierungssitz von {name}?',highlight=True))
    if usa:
        modes.append(dict(id='flag',label='Flaggen',layer='state',format='flags',prompt='Welche Flagge gehört zu {name}?'))
    else:
        modes.append(dict(id='photo',label='Bilderquiz',layer='sight',format='photo',prompt='Welche Sehenswürdigkeit ist das?'))
        modes.append(dict(id='mix',label='Bayern-Mix',format='mixed',members=list(data)))
    write(out/(title.lower()+'.zip'),manifest,svg,files)

convert(True)
convert(False)
sample = dict(schema_version=1,id='inseln',title='Zwei Inseln',layers=[dict(id='islands',label='Inseln',kind='area',items=[dict(id='a',name='Westinsel'),dict(id='b',name='Ostinsel')])],modes=[dict(id='find',label='Insel finden',layer='islands',format='map',prompt='Wo liegt {name}?')])
write(root/'examples/inseln.zip',sample,ET.fromstring('<svg viewBox="0 0 300 160"><path id="a" d="M30 90L65 30L110 70L70 125Z"/><path id="b" d="M180 80L240 30L270 120Z"/></svg>'),{})

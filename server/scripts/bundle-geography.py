#!/usr/bin/env python3
"""Rebuild immutable geographic originals from committed snapshots; no network needed."""
from pathlib import Path
import json, math
root=Path(__file__).resolve().parents[2]
data=root/'frontend/public/data'
out=root/'server/data/geography';out.mkdir(exist_ok=True)
def polygons(g):return g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]
def clipped(line,lat=-27.30):
 result=[];part=[]
 for a,b in zip(line,line[1:]):
  ia,ib=a[1]<=lat,b[1]<=lat
  if ia and not part:part.append(a)
  if ia!=ib:
   t=(lat-a[1])/(b[1]-a[1]);cross=[a[0]+t*(b[0]-a[0]),lat]
   if ia:part.append(cross);result.append(part);part=[]
   else:part=[cross,b]
  elif ib:part.append(b)
 if len(part)>1:result.append(part)
 return result
for topic,file,title,color,order in [('river','rivers','Flüsse','#269ad0',20),('mountain','mountains','Berge','#bf934d',30),('marine','marine','Ozeane & Meere','#358cae',0),('lake','lake','Seen','#33a7bc',10),('city','cities','Städte','#a971dc',30)]:
 profiles=json.loads((data/f'{file}.json').read_text());features=[]
 if topic=='river':
  raw=json.loads((data/'rivers-source.geojson').read_text());index={f['id']:f for f in raw['features']}
 elif topic in ['marine','lake']:
  raw=json.loads((data/f'{topic}-source.geojson').read_text());index={}
  for f in raw['features']:index.setdefault(f['properties']['ne_id'],[]).append(f)
 for p in profiles:
  props={'name':p['name'],'wikipedia_url':p['wikipediaUrl']}
  if p.get('continent'):props['region']=p['continent']
  if p.get('fact'):props['description']=p['fact']
  if p.get('sourceUrls'):props['source_urls']=p['sourceUrls']
  if topic in ['mountain','city']:geom={'type':'Point','coordinates':p['coordinates']}
  elif topic=='river':
   lines=[]
   for identifier in p['sourceFeatureIds']:
    f=index[identifier];g=f['geometry'];parts=g['coordinates'] if g['type']=='MultiLineString' else [g['coordinates']]
    for line in parts:lines.extend(clipped(line) if p['code']=='river-parana' and f['properties']['rivernum']==36 else [line])
   geom={'type':'MultiLineString','coordinates':lines};props['length_km']=p['lengthKm'];props['question']='Wo fließt '+p['name']+'?'
  else:
   polys=[poly for identifier in p['sourceFeatureIds']+p.get('coverageFeatureIds',[]) for f in index[identifier] for poly in polygons(f['geometry'])]
   # Explicitly close source rings, including supplemental marine regions.
   for poly in polys:
    for ring in poly:
     if ring[0]!=ring[-1]:ring.append(ring[0][:])
   geom={'type':'MultiPolygon','coordinates':polys};props['water_type']=p['kind']
   props['label_coordinates']=p['coordinates']
   if topic=='marine':props['selection_priority']=0 if p['kind']=='ocean' else 1
  if topic=='mountain':props['elevation_m']=p['elevationM']
  if topic=='city':props['country_code']=p['countryCode']
  features.append({'type':'Feature','id':p['code'],'geometry':geom,'properties':props})
 fields={'river':[{'key':'length_km','label':'Länge','unit':'km'}],'mountain':[{'key':'elevation_m','label':'Höhe','unit':'m'}],'marine':[{'key':'water_type','label':'Gewässertyp'}],'lake':[{'key':'water_type','label':'Gewässertyp'}],'city':[{'key':'country_code','label':'Land'}]}[topic]
 settings={'style':{'color':color,'point_symbol':'triangle' if topic=='mountain' else 'circle','line_width':3.5,'fill_opacity':0.35},'render_plane':'below_land' if topic=='marine' else 'above_land','order':order,'include_in_mixed':True,'worldwide':topic=='marine','fields':fields}
 doc={'schema_version':2,'task_type':'geographic','title':title,'geography':settings,'items':features}
 (out/f'{topic}.json').write_text(json.dumps(doc,ensure_ascii=False,separators=(',',':'))+'\n')
 print(topic,len(features),(out/f'{topic}.json').stat().st_size)

manifest=[[name,json.loads((out/f'{name}.json').read_text())] for name in ['river','mountain','marine','lake','city']]
(out/'bundled.json').write_text(json.dumps(manifest,ensure_ascii=False,separators=(',',':'))+'\n')

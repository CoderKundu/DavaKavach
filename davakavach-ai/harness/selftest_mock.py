import sys, csv, random
sys.path.insert(0,'' + __import__('os').path.dirname(__import__('os').path.abspath(__file__)) + '')
import providers
gt={}
for r in csv.DictReader(open(__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)),'..','ground_truth','ground_truth.csv'))): gt.setdefault(r['image_file'],[]).append(r)
def mock(path, model, temperature=0):
    import json, os
    f=os.path.basename(str(path)); rows=gt[f]; v=rows[0]['expected_verdict']
    verdict={'ok':'ok','reject_blurry':'blurry','not_medical':'not_medical','reject_selfie':'selfie_or_person'}[v]
    lines=[]; strip={k:None for k in ["brand_text","composition_text","pack_text","expiry_text","batch_text","mrp_text","mrp_value"]}; strip['mrp_fully_visible']=False
    if verdict=='ok':
        for r in rows:
            nm=r['name_as_written']; st=None
            import re
            m=re.match(r'(.*?)\s+([\d.]+\s*(?:mg|mcg)?)$', nm)
            if m: nm,st=m.group(1),m.group(2)
            unread = r['readable']=='no' and temperature>0
            lines.append(dict(line_no=int(r['line_no']),raw_text=nm,medicine_name=None if unread else nm,strength=st,form=r['form'] if r['form'] in ('tablet','capsule','syrup') else 'unknown',dose_pattern=None,duration=None,written_composition=None,read_status='unreadable' if unread else 'clear',alternate_reading=None,crossed_out=r['crossed_out']=='yes',likely_use='unknown',confidence=0.95))
            if r['strip_mrp']:
                strip.update(mrp_text=f"M.R.P. ₹{r['strip_mrp']} for 10", mrp_value=float(r['strip_mrp']), mrp_fully_visible=True, brand_text=r['name_as_written'])
    return json.dumps(dict(image_check=dict(verdict=verdict,image_kind='other',reason=''),lines=lines,strip=strip,overall_confidence=0.9)),100,50
providers.PROVIDERS['gemini']=mock
import run_bench
sys.argv=['x','--provider','gemini','--model','mock-selftest']
run_bench.main()

import glob, pathlib, re, subprocess, time, xml.etree.ElementTree as ET

evidence=pathlib.Path('evidence')
evidence.mkdir(exist_ok=True)
def adb(*args):
    return subprocess.check_output(['adb',*args],timeout=50)
def screenshot(name):
    (evidence/(name+'.png')).write_bytes(adb('exec-out','screencap','-p'))
def tap(label, package=None, wait=65):
    deadline=time.time()+wait
    while time.time()<deadline:
        time.sleep(1)
        try:
            adb('shell','uiautomator','dump','/sdcard/propdf-ui.xml')
            data=adb('exec-out','cat','/sdcard/propdf-ui.xml')
            (evidence/'ui.xml').write_bytes(data)
            tree=ET.fromstring(data)
        except (subprocess.SubprocessError,ET.ParseError):
            continue
        for n in tree.iter('node'):
            if package and package not in n.get('package',''): continue
            if n.get('enabled')=='false': continue
            if not any(re.fullmatch(label,n.get(k,'').strip(),re.I) for k in ('text','content-desc')): continue
            x,y,r,b=map(int,re.findall(r'-?\d+',n.get('bounds')))
            if x>=r or y>=b: continue
            print('Tap',label,n.get('bounds'),flush=True)
            adb('shell','input','tap',str((x+r)//2),str((y+b)//2))
            return
    raise RuntimeError('Could not find '+label)

package='com.makwanacode.propdf'
try:
    print(adb('install',glob.glob('output/*.apk')[0]))
    print(adb('shell','am','start','-W','-n',package+'/.MainActivity'))
    time.sleep(6)
    screenshot('start')
    tap('Create PDF',package)
    time.sleep(4)
    screenshot('editor')
    tap('Save As',package)
    time.sleep(3)
    screenshot('save')
    tap('Save','documentsui')
    time.sleep(3)
    screenshot('saved')
    path=adb('shell','find','/sdcard/Download','-iname','*.pdf').decode().strip().splitlines()
    assert len(path)==1, path
    pdf=adb('exec-out','cat',path[0])
    assert len(pdf)>100 and pdf.startswith(b'%PDF-') and b'%%EOF' in pdf[-256:]
    print('Created and exported a valid PDF',len(pdf),path[0],flush=True)
    (evidence/'saved.pdf').write_bytes(pdf)
    tap('Open',package)
    time.sleep(3)
    tap(r'Untitled-edited(\.pdf)?','documentsui')
    time.sleep(5)
    screenshot('reopened')
    adb('shell','uiautomator','dump','/sdcard/propdf-ui.xml')
    assert b'Untitled-edited' in adb('exec-out','cat','/sdcard/propdf-ui.xml')
    print('Reopened saved PDF via Android file picker')
finally:
    screenshot('last')
    (evidence/'runtime.txt').write_bytes(adb('logcat','-d','-s','AndroidRuntime:E','chromium:I','WebViewFactory:I'))

# The USB project's own system test on the bugs its smaller testbench missed. It needs riscv64-unknown-elf-gcc, so the trial could not run it.
#   cp -r work/nand2mario_usb_hid_host/src work/soc; ./sandbox.sh work/soc python3 -I $PWD/usb-system-test.py $PWD <first mode> <last mode + 1> CFG_MIDI=0
import json,sys,subprocess,os,time,re
from concurrent.futures import ThreadPoolExecutor
CFG=sys.argv[4:]
here=sys.argv[1]; b=os.getcwd(); os.environ["PATH"]="/usr/local/bin:/usr/bin:/bin"
rows=[r for r in json.load(open(here+"/results.json")) if "usb_hid" in r["repo"] and r["outcome"] in("proven","harmless","undecided")]
p=subprocess.run(["make","-n","sim-soc",*CFG],capture_output=True,text=True); iv=[l for l in p.stdout.replace("\\\n"," ").splitlines() if l.startswith("iverilog")][0].split()
f=subprocess.run(["make","fw-sim",*CFG],capture_output=True,text=True); print("fw",f.returncode,(f.stdout+f.stderr)[-300:],flush=True)
if f.returncode: sys.exit()
def go(a):
    r,m=a; n=f"/tmp/{r['id'] if r else 'base'}-{m}"; cmd=[x.replace("DEV_MODE=0",f"DEV_MODE={m}") for x in iv]; cmd[cmd.index("-o")+1]=n+".vvp"
    if r:
        c=open(r["file"],newline="").read(); open(n+".v","w",newline="").write(c[:r["start"]]+r["replacement"]+c[r["end"]:]); cmd=[n+".v" if x==r["file"] else x for x in cmd]
    q=subprocess.run(cmd,capture_output=True,text=True)
    if q.returncode: return "compile",q.stderr[:200],0
    t=time.time()
    try: q=subprocess.run(["vvp","-n",n+".vvp","-none"],capture_output=True,text=True,timeout=120)
    except subprocess.TimeoutExpired: return "timeout","",120
    return q.returncode,"\n".join(l for l in q.stdout.splitlines() if "$finish called" not in l and "VCD" not in l),time.time()-t
with ThreadPoolExecutor(4) as ex:
    modes=range(int(sys.argv[2]),int(sys.argv[3])); base=dict(zip(modes,ex.map(go,[(None,m) for m in modes])))
    for m,x in base.items(): print("base",m,x[0],round(x[2],1),x[1][-160:].replace("\n"," | "),flush=True)
    jobs=[(r,m) for m in modes for r in rows if base[m][0]==0 and base[m][2]<100]
    for (r,m),x in zip(jobs,ex.map(go,jobs)):
        same=x[:2]==base[m][:2]; print("mode",m,"line",r["line"],r["original"][:16],r["outcome"],"SAME" if same else "DIFF %s %s"%(x[0],x[1][-160:].replace("\n"," | ")),flush=True)

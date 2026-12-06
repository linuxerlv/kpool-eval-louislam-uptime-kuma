"""Run independent assertions on immutable Git objects. Exit 0=green, 1=red, 2=harness error."""
import argparse, io, hashlib, json, os, pathlib, shutil, subprocess, sys
from datetime import datetime, timezone
from pathlib import Path
ROOT = Path(__file__).resolve().parent
SOURCES = {
    "ghost":["koenig/kg-utils/src","koenig/kg-markdown-html-renderer/src","koenig/kg-lexical-html-renderer/src"],
    "zettlr":["source/common","source/app/service-providers/fsal/util"],
    "uptime-kuma":["src/pages/EditMaintenance.vue","server/model/maintenance.js","server/socket-handlers/maintenance-socket-handler.js"],
}
def gitexe():
    if os.environ.get("GRADE_GIT"): return os.environ["GRADE_GIT"]
    if os.name=="nt":
        all_git=subprocess.check_output(["where.exe","git"],text=True).splitlines()
        eligible=[x for x in all_git if "msys" not in x.lower()]
        if eligible:return eligible[0]
    return "git"
def dump(p,obj):p.write_text(json.dumps(obj,ensure_ascii=False,indent=2)+"\n",encoding="utf8")
def run(args):
    case=args.case; out=Path(args.out).resolve()
    out.mkdir(parents=True,exist_ok=True)
    source=out/"source"
    repo=Path(args.repo).resolve()
    git=[gitexe(),"-C",str(repo)]
    ref=subprocess.check_output(git+["rev-parse","--verify",args.ref+"^{commit}"],text=True).strip()
    evidence={"case":case,"ref":ref,"timestamp":datetime.now(timezone.utc).isoformat(),"blobs":{}}
    listing=subprocess.check_output(git+["ls-tree","-rz",ref,"--",*SOURCES[case]])
    blobs=[]
    for record in listing.split(b"\0"):
        if not record:continue
        head,rel=record.split(b"\t",1); mode,kind,oid=head.decode().split()
        if kind!="blob" or mode=="120000":continue
        blobs.append((oid,rel.decode("utf8")))
    if not blobs:raise ValueError("No source objects in requested tree")
    output=subprocess.check_output(git+["cat-file","--batch"],input="".join(oid+"\n" for oid,_ in blobs).encode())
    stream=io.BytesIO(output)
    for sha,rel in blobs:
        obj,kind,size=stream.readline().decode().split();data=stream.read(int(size))
        actual=hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()
        if kind!="blob" or sha!=actual or sha!=obj or stream.read(1)!=b"\n":raise ValueError(f"blob mismatch for {rel}")
        file=source/rel;file.parent.mkdir(parents=True,exist_ok=True);file.write_bytes(data)
        evidence["blobs"][rel]=actual
    runner=ROOT/"harness"/(case+".cjs")
    evidence["runtime_bundle_sha256"]=hashlib.sha256((runner.parent/"bundle.cjs").read_bytes()).hexdigest()
    evidence["runner_sha256"]=hashlib.sha256(runner.read_bytes()).hexdigest()
    evidence["dependencies_sha256"]=hashlib.sha256((runner.parent/"package-lock.json").read_bytes()).hexdigest()
    evidence["node"]=subprocess.check_output(["node","--version"],text=True).strip()
    result=subprocess.run(["node",str(runner)],capture_output=True,env={**os.environ,"GRADE_SOURCE":str(source)})
    (out/"stdout.log").write_bytes(result.stdout)
    (out/"stderr.log").write_bytes(result.stderr)
    try:
        data=json.loads(result.stdout); rows=data["results"]
        passed=sum(row["pass"] is True for row in rows)
        if not rows or result.returncode!=int(passed<len(rows)):raise ValueError("result/exit mismatch")
        evidence.update(status="green" if passed==len(rows) else "red",passed=passed,total=len(rows),results=rows)
        exitcode=result.returncode
    except (KeyError,TypeError,ValueError):
        evidence.update(status="infrastructure_error",node_exit=result.returncode)
        exitcode=2
    dump(out/"grade.json",evidence)
    print(f"{case} {ref} {evidence['status']} {evidence.get('passed','?')}/{evidence.get('total','?')} {out/'grade.json'}")
    if exitcode==2:print(result.stderr.decode("utf8","replace"),file=sys.stderr)
    return exitcode
if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case",choices=SOURCES,required=True)
    parser.add_argument("--ref",required=True)
    parser.add_argument("--repo",required=True,type=Path)
    parser.add_argument("--out",required=True,type=Path)
    try:sys.exit(run(parser.parse_args()))
    except (OSError,ValueError,subprocess.CalledProcessError) as exc:
        print(exc,file=sys.stderr);sys.exit(2)

// Run after npm run build with the seven target toolchains installed.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, 'test-output'), {recursive:true});
const dir = fs.mkdtempSync(path.join(root, 'test-output', 'object-copy-'));
const write = (file, text) => fs.writeFileSync(path.join(dir, file), text);
const run = (lang, cmd, args) => execFileSync(cmd, args, {cwd:path.join(dir, lang), stdio:'inherit'});
write('items.deuk', `namespace Inventory
record Item {
  1> int64 cid
  2> list<int32> counts
}
record Weapon extends Item {
  3> int32 attack
}
record Sword extends Weapon {
  4> int32 level
}
record Armor extends Item {
  3> int32 defense
}
record Other {
  1> int64 cid
}
`);
for (const lang of ['javascript','typescript','python','csharp','go','rust','cpp']) {
  run('', process.execPath, [path.join(root,'dist/cli/main.js'),'gen','items.deuk','--lang',lang,'--out',lang]);
  if (lang === 'javascript' || lang === 'typescript') {
    const ts = lang === 'typescript';
    if (ts) run(lang,process.execPath,[require.resolve('typescript/bin/tsc'),'inventory.ts','--strict','--target','ES2022','--module','commonjs','--skipLibCheck']);
    write(lang+'/package.json',JSON.stringify({type:ts?'commonjs':'module'}));
    write(lang+'/test.mjs',`import {Sword, Weapon, Armor, Other} from './inventory.js';
import assert from 'node:assert/strict';
const src = Object.assign(new Sword(), {cid:42n, counts:[2], attack:77});
const dst = Object.assign(new Armor(), {defense:5}).dpAssign(src);
assert.equal(new Weapon().dpAssign(src).attack,77);
assert.deepEqual([dst.cid,dst.defense,dst.counts[0]],[42n,5,2]);
dst.counts[0]=9;
for (const copy of [src.dpClone(), new Sword().dpAssign(src)]) {
  assert.equal(copy.counts[0],2);
  copy.counts[0]=9;
}
assert.equal(src.counts[0],2);
assert.throws(()=>dst.dpAssign(new Other()),/unrelated/);
const changed = {...src.dpSchema(),fields:src.dpSchema().fields.map(f=>({...f,transferKey:f.transferKey.replace('int32','uint32')}))};
dst.dpAssign({dpSchema:()=>changed,dpGet:id=>src.dpGet(id)});
assert.equal(dst.counts[0],9);
`);
    run(lang,process.execPath,['test.mjs']);
  } else if (lang === 'python') {
    write('test.py',`from python.inventory import Sword, Weapon, Armor, Other
from python.dp_shared import DpTypeError
src = Sword(cid=42, counts=[2], attack=77)
dst = Armor(defense=5).dp_assign(src)
assert Weapon().dp_assign(src).attack == 77
assert (dst.cid, dst.defense, dst.counts) == (42,5,[2])
dst.counts[0] = 9
for copy in [src.dp_clone(), Sword().dp_assign(src)]:
    assert copy.counts == [2]
    copy.counts[0] = 9
assert src.counts == [2]
try: dst.dp_assign(Other())
except DpTypeError: pass
else: raise AssertionError()
`);
    run('','python',['test.py']);
  } else if (lang === 'csharp') {
    write('csharp/test.csproj','<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net11.0</TargetFramework><Nullable>enable</Nullable></PropertyGroup></Project>');
    write('csharp/Program.cs',`using Inventory;
var src = new Sword { Cid=42, Counts=new(){2}, Attack=77 };
var dst = new Armor { Defense=5 };
dst.DpAssign(src);
var weapon = new Weapon();
weapon.DpAssign(src);
var same = new Sword();
same.DpAssign(src);
foreach (var copy in new[] { same, src.DpClone() }) {
    if (copy.Attack != 77 || copy.Counts[0] != 2) throw new System.Exception();
    copy.Counts[0] = 9;
}
if (weapon.Attack!=77 || dst.Cid!=42 || dst.Defense!=5 || dst.Counts[0]!=2) throw new System.Exception();
dst.Counts[0]=9;
if (src.Counts[0]!=2) throw new System.Exception();
try { dst.DpAssign(new Other()); throw new System.Exception(); } catch (DpTypeError) {}
`);
    // Another generated module can introduce a local IDpFields in a record's namespace.
    write('csharp/Shadow.cs', 'namespace Bag { public interface IDpFields {} }\n');
    write('extra.deuk', 'namespace Bag\ninclude "items.deuk"\nrecord Held extends Inventory.Item { 3> int32 grade }\n');
    write('merged.deuk', 'namespace Inventory\nrecord Root { 1> int32 marker }\ninclude "extra.deuk"\n');
    run('',process.execPath,[path.join(root,'dist/cli/main.js'),'gen','merged.deuk','--lang','csharp','--no-serializer','--out','shadow']);
    fs.copyFileSync(path.join(dir,'shadow','bag.cs'),path.join(dir,'csharp','bag.cs'));
    run(lang,'dotnet',['run']);
  } else if (lang === 'go') {
    write('go/copy_test.go',`package deukpack
import "testing"
func TestCopy(t *testing.T) {
 src := &Sword{Cid:42,Counts:[]int32{2},Attack:77}
 dst := &Armor{Defense:5}
 w := &Weapon{}
 if !dst.DpAssign(src) || dst.Cid!=42 || dst.Defense!=5 || dst.Counts[0]!=2 || !w.DpAssign(src) || w.Attack!=77 || dst.DpAssign(&Other{}) { t.Fatal("schema") }
 src.DpClone().Counts[0]=9
 dst.Counts[0]=9
 if src.Counts[0]!=2 { t.Fatal("alias") }
}`);
    run(lang,'go',['test','dp_model.go','copy_test.go']);
  } else if (lang === 'rust') {
    write('rust/main.rs',`mod dp_model;
use dp_model::{DpAssign,inventory::*};
fn main() {
 let src=Sword{cid:42,counts:vec![2],attack:77,..Default::default()};
 let mut dst=Armor{defense:5,..Default::default()};
 dst.dp_assign(&src);
 let mut w=Weapon::default(); w.dp_assign(&src);
 assert_eq!((dst.cid,dst.defense,dst.counts[0],w.attack),(42,5,2,77));
 let mut same=src.clone(); same.dp_assign(&src); same.counts[0]=9;
 dst.counts[0]=9;
 assert_eq!(src.counts[0],2);
}`);
    run(lang,'rustc',['--edition=2021','main.rs']);
    run(lang, path.join(dir,lang,process.platform==='win32'?'main.exe':'main'),[]);
  } else {
    write('cpp/main.cpp',`#include "inventory.hpp"
#include <cassert>
int main(){
 inventory::Sword src; src.cid=42; src.counts={2}; src.attack=77;
 inventory::Armor dst; dst.defense=5; dst.dp_assign(src);
 inventory::Weapon w; w.dp_assign(src);
 assert(dst.cid==42 && dst.defense==5 && dst.counts[0]==2 && w.attack==77);
 auto same=src.dp_clone(); same.dp_assign(src); same.counts[0]=9;
 dst.counts[0]=9; assert(src.counts[0]==2);
}`);
    const wsl = process.platform==='win32';
    const args = ['g++','-std=c++20','main.cpp','-o','main'];
    run(lang,wsl?'wsl.exe':'g++',wsl?['-e',...args]:args.slice(1));
    run(lang,wsl?'wsl.exe':'./main',wsl?['-e','./main']:[]);
  }
  console.log(lang+' schema transfer OK');
}

const path=require('node:path');
const Module=require('node:module');
const esbuild=require('esbuild');
async function bundle(contents,{aliases={},plugins=[]}={}) {
 const result=await esbuild.build({
  stdin:{contents,resolveDir:process.env.GRADE_SOURCE},
  bundle:true,platform:'node',target:'node24',format:'cjs',packages:'external',
  alias:aliases,plugins,treeShaking:true,write:false,logLevel:'silent'
 });
 const filename=path.join(__dirname,'subject.cjs');
 const compiled=new Module(filename,module);
 compiled.filename=filename;compiled.paths=module.paths;
 compiled._compile(result.outputFiles[0].text,filename);
 return compiled.exports;
}
module.exports={bundle};

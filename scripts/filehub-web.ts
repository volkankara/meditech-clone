import { readFile, cp } from 'node:fs/promises';
import express from 'express';
import { resolve } from 'node:path';
import postcss from 'postcss';
import type { Plugin } from 'vite';

// Keep the standalone skin inside its portal module. Keyframe selectors are not DOM selectors.
export function filehubWeb(): Plugin {
  const id = 'virtual:filehub-skin.css', root = resolve('filehub/app');
  const processors = resolve('filehub/public/processors');
  return {
    name:'portal-filehub-workspace',
    resolveId(source) { if (source===id) return '\0'+id; },
    async load(source) {
      if (source!=='\0'+id) return;
      const parts = await Promise.all(['palette.css','globals.css','dms.css'].map(async name=>{
        const path = resolve(root,name); this.addWatchFile(path);
        const css = postcss.parse(await readFile(path,'utf8'),{from:path});
        css.walkAtRules('import',r=>{r.remove();});
        css.walkRules(rule=>{
          if (rule.parent?.type==='atrule' && /keyframes$/.test(rule.parent.name)) return;
          rule.selectors = rule.selectors.map(s=>/^(?::root|html|body)\b|^:root$/.test(s)
            ? s.replace(/^(?::root|html|body)/,'.filehub-ui') : '.filehub-ui '+s);
        });
        return css.toString();
      }));
      const extra=resolve('apps/web/src/modules/filehub/theme.css'); this.addWatchFile(extra);
      return parts.join('\n')+'\n'+await readFile(extra,'utf8');
    },
    configureServer(server) {
      const assets = express();
      assets.disable('x-powered-by');
      assets.use(express.static(processors,{index:false}));
      server.middlewares.use('/processors',assets);
    },
    async writeBundle() {
      try { await cp(processors,resolve('dist/web/processors'),{recursive:true}); }
      catch (error) {
        throw new Error('FileHub belge işleme dosyaları kopyalanamadı. npm --prefix filehub run processors:prepare komutunu çalıştırın.', {cause:error});
      }
    },
  };
}

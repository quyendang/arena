import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('live V3 preserves the V2 account, wakes on a mark touch and observes the Vietnam daily budget',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cuty-live-'));
  try{
    // Keep the server's fake clock, market and credentials isolated from other tests.
    const fixture=fileURLToPath(new URL('./fixtures/cuty-live.mjs',import.meta.url));
    const child=spawnSync(process.execPath,[fixture],{encoding:'utf8',timeout:10000,env:{
      CUTY_LIVE_FIXTURE:'1',ARENA_DATA_DIR:dir,PORT:'0',CUTY_DAILY_BUDGET:'3',
      BINANCE_FUTURES_URL:'https://market.invalid',OPENAI_BASE_URL:'https://model.invalid',
      JEV_API_URL:'https://critic.invalid',OPENAI_API_KEY:'test',JEV_API_KEY:'test',
    }});
    assert.ifError(child.error);
    assert.equal(child.status,0,child.stderr||child.stdout);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

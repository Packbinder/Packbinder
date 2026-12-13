import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonLd } from '../src/json-ld.ts';
test('JSON-LD escapes a closing script tag while preserving the parsed value',()=>{
 const value={text:'</script><script>alert("demo")</script>'};
 const output=jsonLd(value);
 assert.ok(!output.includes('<'));
 assert.ok(output.includes('\\u003c/script>'));
 assert.deepEqual(JSON.parse(output),value);
});

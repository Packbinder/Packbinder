import {expect,test} from 'vitest';
import {ygoprodeck} from './index';
import {sourceModuleSchema} from '../../../src/core/modules/source-module';
test('YGOPRODeck exposes only keys and numeric image references',()=>{
 expect(sourceModuleSchema.safeParse(Object.fromEntries(Object.entries(ygoprodeck).filter(([k])=>k!=='images'))).success).toBe(true);
 expect(ygoprodeck.packageFields).toEqual(['keys']);
 expect(ygoprodeck.hosts).toEqual(['db.ygoprodeck.com']);
 expect(ygoprodeck.capabilities.prices.fields).toEqual({});
 expect(ygoprodeck.images!.url('123','small')).toBe('https://images.ygoprodeck.com/images/cards_small/123.jpg');
 expect(ygoprodeck.images!.url('123','large')).toBe('https://images.ygoprodeck.com/images/cards/123.jpg');
 for(const ref of ['../1','1.jpg','','1?x','-1'])expect(ygoprodeck.images!.url(ref,'small')).toBeNull();
});

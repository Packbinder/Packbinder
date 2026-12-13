import { gameManifestSchema } from '../../../../src/core/modules/game-manifest';
import type { GameModule } from '../../../../src/core/modules/game-module';
import { catalogRecordSchema } from '../../../../src/core/catalog/records';
export const foreignModule: GameModule = {
  manifest: gameManifestSchema.parse({ id:'demo-game', kind:'full', names:{de:'Demo',en:'Demo'}, languages:['en'], variants:[{id:'plain',names:{de:'Normal',en:'Plain'}}],
    sources:{'demo-source':{},'demo-alt':{}},primarySource:'demo-source',priceKeys:{plain:[{source:'demo-source',field:'trend'},{source:'demo-source',field:'avg30'}]},
    sealedPriceKeys:[{source:'demo-source',field:'trend'}],sealedCategories:{source:'demo-source',map:{Box:'box_collection'}} }),
  async *load(ctx) {
    const data=await ctx.fetchJson('demo-source','https://example.test/catalog') as unknown[];
    for(const record of data) yield catalogRecordSchema.parse(record);
  },
};
export const foreignRecords = [
  {type:'set',keys:[{source:'demo-source',externalId:'set'},{source:'demo-source',externalId:'set-second'},{source:'demo-alt',externalId:'set-alt'}],code:'synthetic',nameEn:'Synthetic Set',origin:{keys:'demo-source',code:'demo-source',nameEn:'demo-source'}},
  {type:'card',setKey:{source:'demo-alt',externalId:'set-alt'},number:'1',nameEn:'Synthetic Card',variants:['plain'],sourceKeys:[{source:'demo-source',externalId:'card'},{source:'demo-alt',externalId:'card-alt'}],priceKeys:[{variant:'plain',source:'demo-source',externalId:'card',field:'trend'},{variant:'plain',source:'demo-source',externalId:'card',field:'avg30'}],origin:{setKey:'packbinder',number:'demo-source',nameEn:'demo-source',variants:'demo-source',keys:'demo-source',priceKeys:'packbinder'}},
  {type:'sealed',nameEn:'Synthetic Box',keys:[{source:'demo-source',externalId:'box'}],category:{source:'demo-source',value:'Box'},priceKeys:[{source:'demo-source',externalId:'box',field:'trend'}],origin:{nameEn:'demo-source',keys:'demo-source',category:'packbinder',priceKeys:'packbinder'}},
  {type:'set-complete',setKey:{source:'demo-source',externalId:'set'}},
];

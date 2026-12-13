import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
export const manifest = gameManifestSchema.parse({
  id:'cyberpunk', kind:'full', names:{de:'Cyberpunk',en:'Cyberpunk'}, primarySource:'netdeck',
  sources:{netdeck:{},cardmarket:{idGame:23,urlGame:'Cyberpunk',urlCategories:{}}},
  languages:['en','fr'], variants:[{id:'normal',names:{de:'Normal',en:'Normal'}}],
  priceKeys:{normal:[{source:'cardmarket',field:'trend'},{source:'cardmarket',field:'trend-foil'}]}, sealedPriceKeys:[{source:'cardmarket',field:'trend'}],
  priceReferences:[{source:'cardmarket',field:'trend',base:'avg30',confirm:'avg7'},{source:'cardmarket',field:'trend-foil',base:'avg30-foil',confirm:'avg7-foil'}],
  sealedCategories:{source:'cardmarket',map:{
    'Cyberpunk Booster':'booster','Cyberpunk Booster Boxes':'display','Cyberpunk Starter Decks':'deck','Cyberpunk Box Sets':'box_collection',
  }},
});

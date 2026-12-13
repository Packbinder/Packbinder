import {gameManifestSchema} from '../../../src/core/modules/game-manifest';
export const manifest=gameManifestSchema.parse({
 id:'yugioh',kind:'full',names:{de:'Yu-Gi-Oh!',en:'Yu-Gi-Oh!'},primarySource:'cardmarket',
 sources:{cardmarket:{idGame:3,urlGame:'YuGiOh',urlCategories:{}},ygoprodeck:{}},languages:['en','de','fr','it','es','pt'],
 variants:[{id:'normal',names:{de:'Normal',en:'Normal'}}],priceKeys:{normal:[{source:'cardmarket',field:'trend'}]},sealedPriceKeys:[{source:'cardmarket',field:'trend'}],
 priceReferences:[{source:'cardmarket',field:'trend',base:'avg30',confirm:'avg7'}],
 sealedCategories:{source:'cardmarket',map:{'Yugioh Booster':'booster','Yugioh Display':'display','Yugioh Structure Deck':'deck','Yugioh Starter Deck':'deck','Yugioh Special Edition':'box_collection','Yugioh Promo Products':'box_collection','Yugioh Collector Tins':'tin'}},
});

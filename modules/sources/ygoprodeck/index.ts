import {sourceModuleSchema,type SourceModule} from '../../../src/core/modules/source-module';
import {ygoprodeckImages} from './images';
export const ygoprodeck:SourceModule = {...sourceModuleSchema.parse({
 id:'ygoprodeck',attribution:{de:'Kartendaten: YGOPRODeck',en:'Card data: YGOPRODeck'},url:'https://ygoprodeck.com/api-guide/',
 license:'Keine veröffentlichten AGB; nur Schlüssel weitergeben (ADR 0001)',models:['a','ci','b'],packageFields:['keys'],keys:'many',
 minIntervalMs:1000,hosts:['db.ygoprodeck.com'],capabilities:{catalog:true,productList:false,prices:{fields:{}}},
}),images:ygoprodeckImages};

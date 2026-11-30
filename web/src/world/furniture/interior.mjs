import { upholstery } from './upholstery.mjs'

const halfPi = Math.PI / 2

function cup(m,x,y,z) {
  m.lathe(x,y,z,[[.001,0],[.065,0],[.077,.125],[.063,.125],[.057,.016],[.001,.016]],'glaze')
  m.cylinder(x,y+.108,z,.061,.061,.006,'soil')
  m.tube([[x+.065,y+.1,z],[x+.113,y+.1,z],[x+.115,y+.046,z],[x+.07,y+.038,z]],.012,'glaze')
}
function book(m,x,y,z,w,d,color) {
  m.box(x,y+.029,z,w,.046,d,'cream')
  for (const dy of [.003,.056]) m.box(x,y+dy,z,w+.012,.006,d+.018,color)
  m.box(x-w/2,y+.029,z,.012,.056,d+.018,color)
}
function plate(m,x,y,z) {
  m.lathe(x,y,z,[[.001,0],[.14,0],[.195,.026],[.191,.036],[.14,.014],[.001,.014]],'glaze')
  m.box(x+.25,y+.013,z,.024,.014,.29,'steel',[0,0,0],.004)
}
function record(m) {
  m.box(0,.17,0,.94,.22,.78,'walnut',[0,0,0],.034)
  for (const x of [-.35,.35]) for (const z of [-.26,.26]) m.cylinder(x,.03,z,.045,.047,.06,'dark')
  m.box(0,.284,0,.9,.016,.74,'honey')
  m.cylinder(-.09,.304,0,.307,.307,.026,'steel')
  m.cylinder(-.09,.323,0,.29,.29,.017,'dark',undefined,48)
  for (const r of [.13,.19,.25]) m.lathe(-.09,.332,0,[[r-.002,0],[r,.001],[r+.002,0]],'ink')
  m.cylinder(-.09,.338,0,.082,.082,.012,'coral')
  m.cylinder(-.09,.352,0,.011,.011,.025,'brass')
  m.cylinder(.31,.317,-.24,.065,.065,.06,'iron')
  m.tube([[.31,.355,-.24],[.30,.37,-.16],[.24,.369,.105],[.17,.35,.155]],.014,'steel')
  m.box(.164,.349,.163,.062,.032,.073,'dark',[0,-.28,0],.008)
  for (const x of [.31,.39]) m.cylinder(x,.305,.25,.024,.024,.03,'brass')
}
function framed(m,couple) {
  const w = couple ? 1.68 : .83, h = couple ? .97 : .92
  const bars = .042
  m.box(0,h/2,0,w,h,.052,'walnut')
  m.box(0,h/2,.03,w-.068,h-.068,.018,'cream')
  for (const x of [-1,1]) m.box(x*(w-bars)/2,h/2,.045,bars,h,.068,'honey')
  for (const y of [bars/2,h-bars/2]) m.box(0,y,.045,w-bars*2,bars,.068,'honey')
  const iw = w-.19, ih = h-.19
  m.box(0,h/2,.047,iw,ih,.012,couple?'sage':'indigo')
  if (couple) {
    // Two cut-paper profiles with distinct hair, collars and overlapping shoulders.
    for (const [x,hair,skin,shirt,offset] of [[-.25,'walnut','honey','indigo',.04],[.24,'dark','clay','rose',0]]) {
      m.ball(x,.275,.061,.253,.153,.018,shirt)
      m.ball(x,.48+offset,.066,.128,.16,.017,skin)
      m.ball(x-.025,.565+offset,.077,.134,.091,.012,hair,[0,0,.25])
      m.ball(x-.105,.485+offset,.077,.04,.095,.012,hair)
      m.ball(x+.114,.47+offset,.078,.032,.031,.009,skin)
    }
  } else {
    m.cylinder(.145,.65,.06,.087,.087,.013,'ochre',[halfPi,0,0])
    m.extrusion([[-.32,.1],[-.32,.29],[-.09,.55],[.06,.41],[.18,.49],[.32,.34],[.32,.1]],.012,[0,0,.067],'sage')
    m.extrusion([[-.32,.1],[-.32,.22],[-.15,.35],[.06,.26],[.22,.38],[.32,.3],[.32,.1]],.013,[0,0,.079],'forest')
  }
}
function clock(m) {
  const face = [halfPi,0,0]
  m.cylinder(0,.401,0,.4,.4,.098,'walnut',face,48)
  m.cylinder(0,.401,.049,.365,.365,.018,'cream',face,48)
  for (let i=0;i<12;i++) {
    const a=i*Math.PI/6
    m.box(.300*Math.sin(a),.401+.300*Math.cos(a),.064,.015,i%3===0?.072:.041,.01,'brass',[0,0,-a])
  }
  m.beam([0,.401,.077],[-.145,.51,.077],.013,'dark')
  m.beam([0,.401,.081],[.178,.57,.081],.009,'dark')
  m.cylinder(0,.401,.091,.029,.029,.014,'brass',face)
}
function vase(m) {
  m.lathe(0,0,0,[[.001,0],[.17,0],[.19,.035],[.21,.09],[.285,.24],[.274,.37],[.212,.46],
    [.116,.54],[.095,.63],[.117,.644],[.118,.674],[.089,.674],[.076,.625],[.068,.55],[.001,.51]],'mint')
  for (const [r,y] of [[.265,.193],[.274,.213],[.282,.234]]) m.lathe(0,y,0,[[r-.005,0],[r,.008],[r+.002,.015]],'glaze')
}
export function blossom(m,x,y,z,s,color) {
  for (let i=0;i<5;i++) {
    const a=i*Math.PI*2/5
    m.ball(x+Math.cos(a)*.052*s,y,z+Math.sin(a)*.052*s,.067*s,.029*s,.045*s,color,[0,-a,0],8)
  }
  m.ball(x,y+.023*s,z,.038*s,.03*s,.038*s,'ochre',undefined,8)
}
function flowers(m) {
  m.lathe(0,0,0,[[.001,0],[.13,0],[.20,.20],[.165,.36],[.107,.39],[.10,.44],[.082,.44],[.08,.38]],'clay')
  for (let i=0;i<7;i++) {
    const a = i*2.4, x=.20*Math.cos(a),z=.19*Math.sin(a), y=.74+.10*Math.cos(i)
    m.tube([[0,.37,0],[x*.4,.53,z*.4],[x,y,z]],.009,'forest',7)
    m.ball(x*.58+.024,.55,z*.58,.04,.094,.024,'leaf',[0,a,-.53])
    blossom(m,x,y,z,1,i%2?'cream':'bloom')
  }
}
function candles(m) {
  m.lathe(0,0,0,[[.001,0],[.36,0],[.394,.045],[.39,.065],[.33,.046],[.001,.046]],'brass',[1,1,.84])
  for (const [x,z,h,r] of [[-.135,-.05,.43,.097],[.095,.074,.26,.101],[.125,-.123,.34,.072]]) {
    m.cylinder(x,.046+h/2,z,r,r,h,'wax')
    m.cylinder(x,.05+h,z,.009,.009,.045,'dark')
    m.ball(x+.004,.09+h,z,.027,.064,.026,'flame',[0,0,-.12])
  }
}
function consoleUnit(m) {
  m.box(-.09,.094,-.09,.75,.128,.53,'dark',[0,0,0],.032)
  m.box(-.09,.193,-.09,.77,.087,.54,'shell',[0,0,0],.026)
  m.box(-.13,.183,.182,.39,.014,.009,'ink')
  for (let i=0;i<10;i++) m.box(-.37+i*.058,.157,-.363,.035,.025,.009,'ink')
  m.ball(.12,.088,.295,.246,.065,.114,'iron')
  for (const s of [-1,1]) {
    m.ball(.12+s*.174,.073,.354,.075,.061,.11,'dark',[0,s*.33,0])
    m.cylinder(.12+s*.095,.15,.307,.036,.035,.025,'dark')
  }
  m.box(-.016,.151,.253,.075,.014,.026,'shell')
  m.box(-.016,.152,.253,.026,.016,.073,'shell')
  for (const [x,z,color] of [[.24,.246,'rose'],[.278,.267,'mint'],[.24,.286,'ochre']]) m.cylinder(x,.146,z,.014,.014,.016,color)
}

export const interiors = {
  ...upholstery,
  async table(m,asset) { await asset('tableRound',0,0,0,1.68,.87,1.68); cup(m,.28,.87,.14) },
  async chair(m,asset) { await asset('chairModernFrameCushion',0,0,0,.62,1.14,.64) },
  async shelf(m,asset) {
    await asset('bookcaseClosedWide',0,0,0,1.88,1.83,.58)
    for (const [x,y] of [[-.51,.163],[.49,.163],[-.43,.719],[.38,1.275]]) await asset('books',x,y,0,.51,.34,.23)
    await asset('pottedPlant',.45,.719,0,.28,.32,.25)
  },
  async wardrobe(m,asset) {
    await asset('bookcaseClosedDoors',0,0,0,1.66,2.04,.74)
    for (const s of [-1,1]) {
      m.box(s*.394,1.06,.37,.768,1.86,.078,'honey',[0,0,0],.025)
      for (const y of [.63,1.47]) m.box(s*.394,y,.412,.64,.68,.018,'oak',[0,0,0],.022)
      m.beam([s*.077,.97,.442],[s*.077,1.14,.442],.019,'brass')
    }
  },
  async puff(m,asset) { await asset('loungeSofaOttoman',0,0,0,.88,.46,.85) },
  async coffee_table(m,asset) {
    await asset('tableCoffee',0,0,0,1.73,.49,.84)
    book(m,-.35,.49,.035,.38,.25,'indigo'); book(m,-.32,.549,.04,.32,.22,'coral')
    cup(m,.35,.49,.07)
  },
  async dining_table(m,asset) {
    await asset('tableCross',0,0,0,2.56,.91,1.49)
    m.box(0,.915,0,.43,.015,1.48,'sage')
    for(const x of [-.74,.74]) for(const z of [-.46,.46]) plate(m,x,.914,z)
    await asset('pottedPlant',0,.923,0,.29,.35,.26)
  },
  async desk(m,asset) {
    await asset('desk',0,0,0,1.85,.86,.89)
    book(m,-.47,.86,-.10,.41,.27,'sage'); cup(m,.6,.86,-.16)
  },
  dresser(m) {
    for (const s of [-1,1]) for (const t of [-1,1]) m.box(s*.70,.098,t*.248,.122,.196,.127,'walnut')
    m.box(0,.572,0,1.66,.868,.734,'walnut',undefined,.026)
    m.box(0,1.034,0,1.74,.092,.782,'honey',undefined,.023)
    for(let i=0;i<3;i++){
      const y=.304+i*.275
      m.box(0,y,.37,1.57,.251,.071,i===1?'oak':'honey',undefined,.021)
      for(const x of [-.49,.49]) m.beam([x-.062,y,.429],[x+.062,y,.429],.016,'brass')
    }
  },
  async nightstand(m,asset) { await asset('cabinetBedDrawer',0,0,0,.83,.72,.75); await asset('lampRoundTable',.02,.72,0,.25,.49,.25) },
  async vanity(m,asset) {
    await asset('sideTableDrawers',0,0,0,1.76,.9,.82)
    await asset('bathroomMirror',0,.90,-.21,.84,.92,.23)
    for (const [x,h,c] of [[-.65,.12,'mint'],[.6,.16,'rose']]) {
      m.ball(x,.90+h/2,.07,.071,h/2,.055,c); m.cylinder(x,.92+h,.07,.034,.034,.04,'brass')
    }
  },
  async bench(m,asset) { await asset('benchCushion',0,0,0,1.83,1.09,.73) },
  async stool(m,asset) { await asset('stoolBar',0,0,0,.6,.8,.57) },
  async bookcase_narrow(m,asset) {
    await asset('bookcaseOpen',0,0,0,.83,1.89,.53)
    for (const [y,x] of [[.28,-.07],[.795,.07],[1.31,-.11]]) await asset('books',x,y,0,.43,.31,.23)
  },
  async plant(m,asset) { await asset('plantSmall2',0,0,0,.56,.85,.57) },
  async plant_big(m,asset) { await asset('pottedPlant',0,0,0,.85,1.43,.85)
    for(let i=0;i<8;i++) {
      const a=i*2.4,dx=.245*Math.cos(a),dz=.245*Math.sin(a),height=.9+.30*(i%3)/2
      m.tube([[0,.64,0],[dx*.63,height-.09,dz*.63],[dx,height,dz]],.014,'forest',8)
      m.ball(dx,height,dz,.091,.204,.043,i%2?'leaf':'sprout',[.43*Math.cos(a),a,.58*Math.sin(a)])
    } },
  async lamp(m,asset) { await asset('lampRoundFloor',0,0,0,.55,1.84,.56) },
  async tv(m,asset) {
    await asset('cabinetTelevisionDoors',0,0,0,1.94,.62,.66)
    await asset('televisionModern',0,.62,0,1.50,.88,.32)
    m.box(0,1.13,.058,1.415,.69,.007,'ink',[0,0,0],.014)
  },
  async speaker(m,asset) { await asset('speaker',0,0,0,.45,1.41,.47) },
  async fridge(m,asset) { await asset('kitchenFridgeLarge',0,0,0,.96,1.98,1.01) },
  async stove(m,asset) {
    await asset('kitchenStove',-.35,0,0,1.10,.99,.93)
    await asset('kitchenCabinetDrawer',.57,0,0,.74,.99,.93)
  },
  async computer(m,asset) {
    await asset('desk',0,0,0,1.86,.84,.90)
    await asset('computerScreen',-.05,.84,-.19,.99,.71,.22)
    await asset('computerKeyboard',-.10,.84,.16,.70,.06,.24)
    await asset('computerMouse',.44,.84,.16,.12,.054,.19)
  },
  async washer(m,asset) { await asset('washer',0,0,0,.91,1.04,.91) },
  async microwave(m,asset) { await asset('kitchenMicrowave',0,0,0,.87,.52,.62) },
  async mirror(m,asset) { await asset('bathroomMirror',0,0,0,.78,1.12,.23) },
  async floor_cushion(m) {
    m.box(0,.13,0,.85,.26,.79,'indigo',[0,0,0],.12)
    m.box(0,.128,0,.856,.014,.797,'sage',[0,0,0],.006)
    m.ball(0,.259,0,.039,.012,.039,'brass')
  },
  async toybox(m,asset) {
    m.box(0,.10,0,1.6,.13,.78,'walnut')
    for(const z of [-.365,.365]) {
      m.box(0,.34,z,1.64,.48,.067,'sage',[0,0,0],.028)
      m.box(0,.58,z,1.67,.07,.084,'honey')
    }
    for(const x of [-.785,.785]) m.box(x,.34,0,.07,.48,.72,'sage')
    await asset('bear',-.37,.28,-.015,.51,.61,.37)
    m.ball(.29,.50,.06,.191,.191,.191,'ochre')
    m.box(.49,.52,-.14,.23,.23,.23,'rose',[0,.33,.10],.022)
  },
  frame:m=>framed(m,false), frame_couple:m=>framed(m,true), clock, candles, vase, flowers, console: consoleUnit, record_player:record,
}

/**
 * Marinas and community docks that aren't landmarks, traced by hand over the 2019 Texas state
 * photos at 15 cm (TxGIO StratMap 2019 CapArea, flown with the lake within 0.5 m of full), in world
 * meters (+x east, -z north). The private-docks bake (tools/bake-docks) found them as patches too big
 * for one dock and skips them. Roof colours are each roof's own, read from the photo.
 *
 * They have no names here: a crash says "a marina dock", they get no windsock and no landing mark.
 */
import type { MarinaDocks } from './marinaDocks';

export const OTHER_MARINAS: readonly MarinaDocks[] = [
  {
    id: 'm01', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-785.5, -5466], to: [-697.5, -5415.5], width: 27.5, roof: 0xc6d1d4 },
      { kind: 'covered', from: [-811.5, -5448], to: [-727.5, -5361], width: 28, roof: 0xc6d1d4 },
      { kind: 'covered', from: [-676.5, -5444.5], to: [-676.5, -5425], width: 17, roof: 0xc8ccc6 },
      { kind: 'covered', from: [-662, -5421], to: [-594, -5421], width: 19.5, roof: 0x6a87ab },
      { kind: 'covered', from: [-834.5, -5426.5], to: [-762, -5330], width: 25, roof: 0xc6d1d5 },
      { kind: 'covered', from: [-687.5, -5413.5], to: [-668.5, -5413.5], width: 17, roof: 0xe4e7e2 },
      { kind: 'covered', from: [-857, -5402], to: [-818, -5294.5], width: 22.5, roof: 0xc3ced3 },
      { kind: 'walk', from: [-787, -5457], to: [-796, -5450], width: 3.5 },
      { kind: 'walk', from: [-815, -5433], to: [-822, -5426.5], width: 4 },
      { kind: 'walk', from: [-837.5, -5412], to: [-847.5, -5403], width: 5 },
      { kind: 'ramp', from: [-603, -5429], to: [-594, -5440], width: 3 },
    ],
  },
  {
    id: 'm02', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-3403, -4731.5], to: [-3379.5, -4670.5], width: 22, roof: 0x589fa8 },
      { kind: 'covered', from: [-3435.5, -4721], to: [-3408.5, -4658], width: 18, roof: 0x6f97ad },
      { kind: 'covered', from: [-3472, -4714.5], to: [-3455.5, -4673], width: 17.5, roof: 0x6dadb2 },
      { kind: 'covered', from: [-3505.5, -4707], to: [-3473.5, -4632.5], width: 18, roof: 0x88bcc4 },
      { kind: 'covered', from: [-3532, -4695], to: [-3503, -4627], width: 17.5, roof: 0x80b8c1 },
      { kind: 'covered', from: [-3567.5, -4684], to: [-3534, -4609], width: 26, roof: 0xb2cfc4 },
      { kind: 'covered', from: [-3602, -4661], to: [-3569.5, -4595], width: 22, roof: 0xb1cdc3 },
      { kind: 'covered', from: [-3648, -4646.5], to: [-3613, -4567.5], width: 34, roof: 0x5c9ca7 },
      { kind: 'walk', from: [-3374, -4678], to: [-3522, -4621], width: 3 },
      { kind: 'walk', from: [-3522, -4621], to: [-3690, -4548], width: 3 },
      { kind: 'ramp', from: [-3448, -4652], to: [-3409.5, -4576.1], width: 3 },
      { kind: 'open', from: [-3730, -4648], to: [-3368, -4787], width: 6 },
      { kind: 'covered', from: [-3703, -4626.5], to: [-3665.5, -4549.5], width: 23, roof: 0x45869a },
    ],
  },
  {
    id: 'm03', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-1181, -4384], to: [-1157.5, -4384], width: 16, roof: 0xd9dcd7 },
      { kind: 'covered', from: [-1183, -4379], to: [-1299.5, -4343.5], width: 21.5, roof: 0xc9cecc },
      { kind: 'covered', from: [-1149, -4339.5], to: [-1285.5, -4295.5], width: 30, roof: 0xc4c9c6 },
      { kind: 'covered', from: [-1137.5, -4296.5], to: [-1274, -4252], width: 25, roof: 0xcacfcc },
      { kind: 'covered', from: [-1258, -4195.5], to: [-1252, -4147.5], width: 18, roof: 0xbabebd },
      { kind: 'covered', from: [-1284.5, -4188], to: [-1276, -4143.5], width: 18, roof: 0xbbbfbe },
      { kind: 'covered', from: [-1234, -4178.5], to: [-1228, -4157.5], width: 15, roof: 0xbfc3c2 },
      { kind: 'covered', from: [-1213, -4239.5], to: [-1127, -4265], width: 15, roof: 0xbbc1bf },
      { kind: 'covered', from: [-1257, -4212.5], to: [-1119, -4231], width: 16, roof: 0xbfc8c9 },
      { kind: 'covered', from: [-1268, -4243], to: [-1265, -4217], width: 12, roof: 0xdbdfdd },
      { kind: 'walk', from: [-1297, -4352], to: [-1273, -4248], width: 3 },
      { kind: 'walk', from: [-1276, -4255], to: [-1340, -4238], width: 3 },
      { kind: 'ramp', from: [-1340, -4238], to: [-1375.6, -4228.7], width: 3 },
      { kind: 'walk', from: [-1130, -4374], to: [-1093, -4211], width: 3 },
      { kind: 'walk', from: [-1093, -4211], to: [-1201, -4156], width: 3 },
    ],
  },
  {
    id: 'm04', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-4024, -3610], to: [-3955.5, -3591.5], width: 19, roof: 0x5e82ae },
      { kind: 'covered', from: [-4053, -3576], to: [-3978.5, -3563], width: 21.5, roof: 0x5376a5 },
      { kind: 'covered', from: [-4099, -3548.5], to: [-4047.5, -3529.5], width: 22, roof: 0x5a7ba5 },
      { kind: 'covered', from: [-4116.5, -3510], to: [-4059, -3489], width: 24, roof: 0x5b7eac },
      { kind: 'covered', from: [-4133.5, -3470.5], to: [-4074.5, -3452], width: 21, roof: 0x577aa9 },
      { kind: 'covered', from: [-4138, -3428.5], to: [-4080, -3415.5], width: 20, roof: 0x7da8c5 },
      { kind: 'walk', from: [-4054, -3587.3], to: [-4126, -3514.7], width: 5 },
      { kind: 'walk', from: [-4126, -3514.7], to: [-4148, -3422.6], width: 5 },
      { kind: 'walk', from: [-3978, -3572.4], to: [-3950, -3556.2], width: 3 },
      { kind: 'ramp', from: [-3950, -3556], to: [-3870.4, -3521.9], width: 3 },
      { kind: 'covered', from: [-4153.5, -3395], to: [-4089, -3386], width: 20, roof: 0x7096bc },
      { kind: 'covered', from: [-4160, -3368], to: [-4097.5, -3353.5], width: 20, roof: 0x5d80ae },
      { kind: 'covered', from: [-4171, -3333], to: [-4121, -3318.5], width: 22, roof: 0x5e87b4 },
      { kind: 'walk', from: [-4148, -3422.6], to: [-4167, -3342], width: 4 },
      { kind: 'walk', from: [-4171.5, -3416.5], to: [-4190.5, -3310], width: 3 },
      { kind: 'walk', from: [-4170, -3299.5], to: [-4126, -3294], width: 3 },
    ],
  },
  {
    id: 'm05', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-3916, -4247.5], to: [-3999.5, -4119.5], width: 16.5, roof: 0x5871b0 },
      { kind: 'covered', from: [-3886, -4227.5], to: [-3972.5, -4094.5], width: 24.5, roof: 0x5a72b1 },
      { kind: 'covered', from: [-4022, -4083], to: [-4083, -3883], width: 15, roof: 0x667fbd },
      { kind: 'covered', from: [-3993.5, -4074.5], to: [-4054.5, -3874.5], width: 21.5, roof: 0x657ebc },
      { kind: 'covered', from: [-3901.5, -4032], to: [-3905, -3981.5], width: 13.5, roof: 0xaaacb7 },
      { kind: 'open', from: [-3977, -3989], to: [-3951, -3979], width: 12 },
      { kind: 'open', from: [-3939.5, -3967.5], to: [-3912.5, -3960.5], width: 13.5 },
      { kind: 'walk', from: [-3960, -4097.5], to: [-3875, -4031], width: 3 },
      { kind: 'ramp', from: [-3875, -4031], to: [-3858, -4018], width: 3 },
      { kind: 'walk', from: [-3993, -4119], to: [-3977, -4110], width: 3 },
      { kind: 'walk', from: [-4006, -3998.4], to: [-3897, -3958], width: 3 },
      { kind: 'ramp', from: [-3897, -3958], to: [-3880, -3955], width: 3 },
      { kind: 'walk', from: [-4037, -4007.6], to: [-4026, -4004], width: 3 },
      { kind: 'open', from: [-3925, -3942], to: [-3925, -3890], width: 12 },
      { kind: 'ramp', from: [-3921, -3923.5], to: [-3881, -3926.1], width: 2.5 },
    ],
  },
  {
    id: 'm06', unnamed: true, boats: 'sail',
    rows: [
      { kind: 'open', from: [-810.5, -5873.5], to: [-762, -5869], width: 18 },
      { kind: 'open', from: [-809, -5832.5], to: [-768.5, -5826.5], width: 18.5 },
      { kind: 'open', from: [-839.5, -5804], to: [-778.5, -5782], width: 22 },
      { kind: 'open', from: [-842.5, -5757.5], to: [-798, -5757.5], width: 18.5 },
      { kind: 'ramp', from: [-764, -5870], to: [-736.3, -5861.7], width: 3 },
      { kind: 'ramp', from: [-770, -5831], to: [-751, -5822.7], width: 3 },
      { kind: 'ramp', from: [-778, -5780], to: [-759.1, -5774.1], width: 3 },
      { kind: 'walk', from: [-800, -5759.7], to: [-766, -5761.3], width: 3 },
      { kind: 'walk', from: [-904, -5741.7], to: [-876, -5749.8], width: 3 },
      { kind: 'walk', from: [-876, -5749.8], to: [-852, -5774.1], width: 3 },
    ],
  },
  {
    id: 'm06b', unnamed: true, boats: 'power',
    rows: [
      { kind: 'open', from: [-779, -5653], to: [-832, -5625], width: 19.5 },
      { kind: 'covered', from: [-833, -5625], to: [-864.5, -5606], width: 17.5, roof: 0xd4d8d5 },
      { kind: 'open', from: [-744, -5679], to: [-779, -5653], width: 12 },
      { kind: 'ramp', from: [-748, -5676], to: [-735, -5679], width: 3 },
    ],
  },
  {
    id: 'm07', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [2308, -4292], to: [2408, -4225], width: 20, roof: 0xdfe0d6 },
      { kind: 'open', from: [2331.5, -4325], to: [2395, -4285], width: 20, boats: 'sail' },
      { kind: 'covered', from: [2394, -4283], to: [2426, -4269], width: 18, roof: 0xe3e4db },
      { kind: 'open', from: [2399.5, -4347.5], to: [2430.5, -4337.5], width: 18, boats: 'sail' },
      { kind: 'open', from: [2430, -4336], to: [2457, -4333], width: 18 },
      { kind: 'covered', from: [2457, -4329], to: [2487, -4329], width: 17, roof: 0x4b6aab },
      { kind: 'open', from: [2490, -4331], to: [2516, -4332], width: 14 },
      { kind: 'open', from: [2429, -4387], to: [2522, -4365], width: 14 },
      { kind: 'walk', from: [2516, -4329], to: [2552, -4454], width: 3 },
      { kind: 'ramp', from: [2328, -4318], to: [2312, -4328], width: 3 },
    ],
  },
  {
    id: 'm08', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-4101, 26], to: [-4071.5, 55.5], width: 19.5, roof: 0x99cac5 },
      { kind: 'covered', from: [-4112, 77], to: [-4082, 83.5], width: 19, roof: 0xbed4cc },
      { kind: 'covered', from: [-4070.5, 106.5], to: [-4096.5, 122], width: 20.5, roof: 0xbfd5cd },
      { kind: 'covered', from: [-4054, 148], to: [-4080, 160.5], width: 20, roof: 0x9fc9c3 },
      { kind: 'covered', from: [-4035.5, 164.5], to: [-4005.5, 190.5], width: 10.5, roof: 0x9ecbc8 },
      { kind: 'ramp', from: [-4072, 53], to: [-4037.2, 86.4], width: 2 },
      { kind: 'ramp', from: [-4081, 83], to: [-4050, 91], width: 2 },
      { kind: 'ramp', from: [-4066, 103], to: [-4055.3, 97.7], width: 2 },
      { kind: 'ramp', from: [-4050, 145], to: [-4038, 140.5], width: 2 },
      { kind: 'ramp', from: [-4005, 184], to: [-3999, 177], width: 2 },
    ],
  },
  {
    id: 'm09', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-5159, 946], to: [-5200, 1058.5], width: 19.5, roof: 0xd6dbda },
      { kind: 'covered', from: [-5204.5, 960.5], to: [-5268, 1101], width: 22, roof: 0xc8cfce },
      { kind: 'covered', from: [-5248.5, 972], to: [-5312, 1108.5], width: 21.5, roof: 0xd9dede },
      { kind: 'ramp', from: [-5202, 1056], to: [-5203.4, 1081], width: 2.5 },
      { kind: 'ramp', from: [-5240, 1060.8], to: [-5210.5, 1083.6], width: 2.5 },
      { kind: 'walk', from: [-5276, 1046.7], to: [-5258, 1053.5], width: 2.5 },
      { kind: 'open', from: [-5118, 947], to: [-5172, 1076.6], width: 20, boats: 'sail' },
      { kind: 'ramp', from: [-5172, 1076.6], to: [-5177.7, 1088.6], width: 2.5 },
      { kind: 'open', from: [-5082, 972.6], to: [-5136, 1069.6], width: 20, boats: 'sail' },
      { kind: 'ramp', from: [-5136, 1069.6], to: [-5151.2, 1104.5], width: 2.5 },
      { kind: 'open', from: [-5058, 996.6], to: [-5104, 1078.8], width: 18, boats: 'sail' },
      { kind: 'ramp', from: [-5104, 1078.8], to: [-5117, 1112.7], width: 2.5 },
      { kind: 'open', from: [-5018, 1008.4], to: [-5068, 1095], width: 20, boats: 'sail' },
      { kind: 'ramp', from: [-5068, 1095], to: [-5082, 1122], width: 2.5 },
      { kind: 'open', from: [-5048, 1102], to: [-4976, 1157.4], width: 16, boats: 'sail' },
      { kind: 'ramp', from: [-5018, 1143.5], to: [-5035.1, 1159.8], width: 2.5 },
    ],
  },
  {
    id: 'm10', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-13130, -2866.5], to: [-13219.5, -2857], width: 15, roof: 0xb7cad3 },
      { kind: 'covered', from: [-13185.5, -2847.5], to: [-13189, -2789], width: 17, roof: 0xbbc8ca },
      { kind: 'covered', from: [-13210, -2778], to: [-13172, -2778], width: 19, roof: 0x6a8aac },
      { kind: 'covered', from: [-13189, -2767.7], to: [-13189, -2722.9], width: 16, roof: 0x99aab0 },
      { kind: 'covered', from: [-13185.5, -2714], to: [-13195, -2654.5], width: 18, roof: 0xdbe1df },
      { kind: 'covered', from: [-13199, -2649.5], to: [-13219.5, -2608], width: 18, roof: 0xafc5ce },
      { kind: 'ramp', from: [-13210, -2781.5], to: [-13255, -2783.4], width: 2.5 },
    ],
  },
  {
    id: 'm11', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [619.4, 95.8], to: [672.6, 50.2], width: 50, roof: 0xe4e7e4 },
      { kind: 'ramp', from: [662, 95], to: [710, 172.3], width: 3 },
    ],
  },
  {
    id: 'm12', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-3591, -4465.5], to: [-3661, -4398], width: 23, roof: 0x59a0a9 },
      { kind: 'covered', from: [-3557, -4432], to: [-3611, -4378.5], width: 32.5, roof: 0x589fa8 },
      { kind: 'covered', from: [-3523, -4398], to: [-3569.5, -4348], width: 27, roof: 0x5da3ab },
      { kind: 'open', from: [-3509, -4358.5], to: [-3489, -4336.5], width: 22 },
      { kind: 'open', from: [-3531, -4338.5], to: [-3510.5, -4315.5], width: 23 },
      { kind: 'walk', from: [-3586, -4463], to: [-3481, -4356.8], width: 3 },
      { kind: 'ramp', from: [-3513, -4399.5], to: [-3455.5, -4428.2], width: 3 },
    ],
  },
  {
    id: 'm13', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-7924, 1301.5], to: [-7981, 1327], width: 17, roof: 0x7496b9 },
      { kind: 'covered', from: [-7828.5, 1326.5], to: [-7814.5, 1361.5], width: 26.5, roof: 0x7da0bd },
      { kind: 'covered', from: [-7904, 1340.5], to: [-7886, 1390], width: 22, roof: 0x7699bb },
      { kind: 'covered', from: [-7866.5, 1340], to: [-7853.5, 1377], width: 26, roof: 0x7d9fbc },
      { kind: 'covered', from: [-7969, 1365], to: [-7937, 1414], width: 28, roof: 0x3d5792 },
      { kind: 'walk', from: [-7957, 1415], to: [-7797, 1349.2], width: 3 },
      { kind: 'walk', from: [-7994, 1325], to: [-7957, 1415], width: 3 },
      { kind: 'walk', from: [-7984, 1345.7], to: [-8030, 1342], width: 2.5 },
      { kind: 'walk', from: [-8007, 1427.7], to: [-7962, 1419.6], width: 2.5 },
    ],
  },
  {
    id: 'm14', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-630.5, -7985], to: [-357, -8046], width: 24, roof: 0x6379af },
      { kind: 'covered', from: [-620.5, -7919], to: [-385.5, -7943.5], width: 25, roof: 0x5f74aa },
      { kind: 'walk', from: [-626, -7976.5], to: [-615, -7901.6], width: 3 },
      { kind: 'ramp', from: [-615, -7901.6], to: [-613.3, -7874.5], width: 3 },
      { kind: 'walk', from: [-687, -7957], to: [-629, -7977.6], width: 3 },
      { kind: 'open', from: [-630, -7960], to: [-630, -7935], width: 12 },
      { kind: 'open', from: [-664, -7892.8], to: [-627, -7895], width: 10 },
    ],
  },
  {
    id: 'm15', unnamed: true, boats: 'sail',
    rows: [
      { kind: 'open', from: [-357.5, -1083], to: [-400, -962.5], width: 20 },
      { kind: 'open', from: [-454, -990.5], to: [-405.5, -951.5], width: 20 },
      { kind: 'open', from: [-482.5, -974.5], to: [-427, -925], width: 15 },
      { kind: 'ramp', from: [-402, -958], to: [-412.8, -917.4], width: 3 },
      { kind: 'ramp', from: [-430, -928], to: [-414.9, -912.9], width: 2.5 },
    ],
  },
  {
    id: 'm16', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-10752, -5584], to: [-10750.5, -5546.5], width: 18, roof: 0x8cb0c7 },
      { kind: 'covered', from: [-10673.5, -5566.5], to: [-10698, -5565], width: 19, roof: 0x83a7c3 },
      { kind: 'covered', from: [-10721.5, -5569], to: [-10720.5, -5549.5], width: 18.5, roof: 0x80a5c1 },
      { kind: 'covered', from: [-10653, -5564.5], to: [-10635.5, -5525], width: 20.5, roof: 0x83a8c3 },
      { kind: 'covered', from: [-10594.5, -5502.5], to: [-10638.5, -5498.5], width: 17, roof: 0xa5bdb7 },
      { kind: 'covered', from: [-10591.5, -5472], to: [-10635.5, -5467.5], width: 17.5, roof: 0x98b4ae },
      { kind: 'walk', from: [-10742, -5550.2], to: [-10730, -5552.1], width: 2.5 },
      { kind: 'walk', from: [-10711, -5555.5], to: [-10697, -5557.8], width: 2.5 },
      { kind: 'walk', from: [-10673.4, -5560], to: [-10661, -5561.3], width: 2.5 },
      { kind: 'walk', from: [-10644, -5523.3], to: [-10638, -5508.3], width: 2.5 },
      { kind: 'walk', from: [-10637, -5492.2], to: [-10635, -5478.3], width: 2.5 },
      { kind: 'walk', from: [-10639, -5499], to: [-10725, -5473.7], width: 3 },
      { kind: 'ramp', from: [-10725, -5473.7], to: [-10757, -5464.5], width: 3 },
    ],
  },
  {
    id: 'm17', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-4441.5, -5222], to: [-4436.5, -5193.5], width: 20, roof: 0xa6cbc9 },
      { kind: 'covered', from: [-4415, -5168], to: [-4445.5, -5157], width: 26.5, roof: 0xb8d1cc },
    ],
  },
  {
    id: 'm18', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-12711.5, -3040], to: [-12734, -3027], width: 21, roof: 0x516ead },
      { kind: 'covered', from: [-12762, -3022], to: [-12750.5, -3001.5], width: 18.5, roof: 0x526fad },
    ],
  },
  {
    id: 'm19', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [2695, -4397], to: [2695, -4373.5], width: 14.5, roof: 0xe1e1d7 },
      { kind: 'covered', from: [2635.5, -4365.5], to: [2694, -4362.5], width: 22, roof: 0xb8bdbb },
      { kind: 'covered', from: [2701.5, -4358.5], to: [2767.5, -4354], width: 21.5, roof: 0xc9cdcb },
    ],
  },
  {
    id: 'm20', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-2642, -4547], to: [-2644.5, -4509], width: 10.5, roof: 0xc4d0d5 },
    ],
  },
  {
    id: 'm21', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-5140.5, 1480.5], to: [-5098.5, 1482.5], width: 23, roof: 0xb47673 },
    ],
  },
  {
    id: 'm22', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-10029, -729.5], to: [-9987.5, -705.5], width: 18, roof: 0xa8bdb2 },
    ],
  },
  {
    id: 'm23', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-4228, -2363], to: [-4266.5, -2328.5], width: 17, roof: 0xa6b0b2 },
    ],
  },
  {
    id: 'm24', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-8567, -7781], to: [-8609, -7754.5], width: 11.5, roof: 0xe2e6e6 },
      { kind: 'covered', from: [-8549.5, -7761], to: [-8588, -7727.5], width: 20.5, roof: 0xe2e6e5 },
    ],
  },
  {
    id: 'm26', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-12009.5, -8254], to: [-11978.5, -8254], width: 24, roof: 0xacb8bd },
    ],
  },
  {
    id: 'm29', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-5502, 2160.5], to: [-5538, 2184], width: 13, roof: 0xe4e9ea },
    ],
  },
  {
    id: 'm31', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-4884.5, -804.5], to: [-4890, -780.5], width: 17.5, roof: 0xcad2c6 },
    ],
  },
  {
    id: 'm28', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-9521, -8806.5], to: [-9521, -8779.5], width: 26.5, roof: 0xb3c1c3 },
    ],
  },
  {
    id: 'm30', unnamed: true, boats: 'power',
    rows: [
      { kind: 'open', from: [2608.5, -479.5], to: [2633.5, -471], width: 13 },
      { kind: 'open', from: [2636, -469], to: [2671, -457], width: 13.5 },
      { kind: 'open', from: [2674, -455.5], to: [2692, -452.5], width: 12 },
      { kind: 'open', from: [2800.5, -451], to: [2722, -444.5], width: 11.5 },
      { kind: 'open', from: [2701, -445.5], to: [2716, -445.5], width: 12.5 },
      { kind: 'open', from: [2807.5, -445.5], to: [2834, -421.5], width: 11.5 },
      { kind: 'covered', from: [2608.5, -437], to: [2659.5, -428], width: 17.5, roof: 0xe5e6e4 },
      { kind: 'covered', from: [2709.5, -417], to: [2735, -412.5], width: 9.5, roof: 0xbac5c5 },
    ],
  },
  {
    id: 'm25', unnamed: true, boats: 'power',
    rows: [
      { kind: 'covered', from: [-8561, -2191], to: [-8137, -2187], width: 20, roof: 0x5f7177 },
      { kind: 'covered', from: [-8296.5, -2155.5], to: [-8143, -2150], width: 20, roof: 0x586972 },
      { kind: 'covered', from: [-8335, -2122.5], to: [-8145, -2112.5], width: 18, roof: 0x2a3f41 },
      { kind: 'walk', from: [-8143, -2183.5], to: [-8143, -2113], width: 4 },
      { kind: 'ramp', from: [-8141, -2103], to: [-8190, -2090], width: 3 },
      { kind: 'walk', from: [-8136.5, -2203], to: [-8101, -2172.5], width: 3 },
    ],
  },
];

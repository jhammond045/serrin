import { BoxGeometry } from 'three';

type Box = (x:number,y:number,z:number,w:number,h:number,d:number,material:number,name?:string) => number;

// Tiny test fixtures with standard glTF materials and one shared cube.
// Only the floor and storey nodes have names, so they are easy to spot in the setup tool.
function writeModel(build: (box: Box, group: (name: string, children: number[]) => number) => number[]): Uint8Array {
  const cube = new BoxGeometry(1, 1, 1);
  const buffers = [cube.attributes.position.array, cube.attributes.normal.array, cube.index!.array];
  const palette = [[0.81,0.59,0.35], [0.85,0.82,0.73], [0.17,0.35,0.36], [0.91,0.27,0.16], [0.13,0.1,0.08]];
  const nodes: object[] = [];
  const box: Box = (x,y,z,w,h,d,material,name) =>
    nodes.push({name, mesh:material,translation:[x,y+h/2,z],scale:[w,h,d]}) - 1;
  const roots = build(box, (name, children) => nodes.push({name, children}) - 1);
  let byteLength = 0;
  const bufferViews = buffers.map(data => {
    const offset = byteLength;
    byteLength += data.byteLength;
    return { buffer:0, byteOffset:offset, byteLength:data.byteLength };
  });
  const gltf = {
    asset:{version:'2.0'}, scene:0, scenes:[{nodes:roots}], nodes,
    materials:palette.map(rgb => ({pbrMetallicRoughness:{baseColorFactor:[...rgb,1],metallicFactor:0,roughnessFactor:0.8}})),
    meshes:palette.map((_,material) => ({primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2,material}]})),
    buffers:[{byteLength}], bufferViews,
    accessors:[
      {bufferView:0,componentType:5126,count:24,type:'VEC3',min:[-0.5,-0.5,-0.5],max:[0.5,0.5,0.5]},
      {bufferView:1,componentType:5126,count:24,type:'VEC3'},
      {bufferView:2,componentType:5123,count:36,type:'SCALAR'},
    ],
  };
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const length = Math.ceil(json.byteLength/4)*4;
  const file = new Uint8Array(28+length+byteLength);
  const data = new DataView(file.buffer);
  [0x46546c67,2,file.length,length,0x4e4f534a].forEach((value,i) => data.setUint32(i*4,value,true));
  file.fill(32,20,20+length);
  file.set(json,20);
  data.setUint32(20+length,byteLength,true);
  data.setUint32(24+length,0x004e4942,true);
  buffers.forEach((buf,i) => file.set(new Uint8Array(buf.buffer,buf.byteOffset,buf.byteLength),28+length+bufferViews[i].byteOffset));
  return file;
}

const twoRooms = (box: Box): number[] => [
  box(-2,0,0,4,0.2,4,0,'living'),
  box(2,0,0,4,0.2,4,1,'kitchen'),
  box(0,0.2,-2,8.2,2.3,0.12,1),
  box(-4,0.2,0,0.12,2.3,4,1),
  box(0,0.2,-0.9,0.12,1.15,2.2,1),
  box(-3.25,0.2,0,1.1,0.44,2.7,3),
  box(-3.69,0.64,0,0.24,0.44,2.7,3),
  box(-1.6,0.2,0,0.94,0.36,1.4,4),
  box(2,0.2,-1.52,3.6,0.9,0.76,2),
  box(2,1.1,-1.52,3.7,0.08,0.83,1),
  box(2,0.2,0.49,2.1,0.86,0.9,2),
  box(2,1.06,0.49,2.2,0.08,0.98,0),
];

/** One storey. */
export const exampleModel = (): Uint8Array => writeModel(twoRooms);

/** The same rooms with a bedroom and a landing on top, in one object per storey. */
export const exampleStoreys = (): Uint8Array => writeModel((box, group) => [
  group('ground', [...twoRooms(box), box(0,-0.1,0,11,0.1,7,2)]),
  group('upper', [
    box(-1,2.5,0,6,0.2,4,0,'bedroom'),
    box(3,2.5,0,2,0.2,4,1,'landing'),
    box(0,2.7,-2,8.2,2.3,0.12,1),
    box(-4,2.7,0,0.12,2.3,4,1),
    box(2,2.7,-0.9,0.12,1.15,2.2,1),
    box(-2.2,2.7,-0.5,1.9,0.46,2.6,3),
    box(-2.2,3.16,-1.5,1.7,0.12,0.5,1),
    box(0.9,2.7,-1.5,1.4,1.5,0.7,2),
    box(3.2,2.7,-1.6,1,0.8,0.5,4),
  ]),
]);

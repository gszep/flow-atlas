// One pass over observed reference bits; overlaps count once but contribute to each gate's density.
struct Params { n:u32, words:u32, gates:u32, side:u32, lo:vec2f, span:vec2f };
@group(0) @binding(0) var<uniform> p:Params;
@group(0) @binding(1) var<storage,read> labels:array<u32>;
@group(0) @binding(2) var<storage,read> xy:array<vec2f>;
@group(0) @binding(3) var<storage,read> base:array<u32>;
@group(0) @binding(4) var<storage,read_write> colors:array<u32>;
@group(0) @binding(5) var<storage,read> gates:array<vec2u>;
@group(0) @binding(6) var<storage,read_write> grid:array<atomic<u32>>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid:vec3u) {
  let i=gid.x;
  if(i>=p.n){return;}
  let alpha=base[i]&0xff000000u;
  colors[i]=alpha|0x002b2522u;
  if(alpha==0u){return;}
  let uv=(xy[i]-p.lo)/p.span;
  var hit=false;
  for(var j=0u;j<p.gates;j++){
    let g=gates[j];
    if((labels[i*p.words+g.x/32u] & (1u<<(g.x%32u)))==0u){continue;}
    colors[i]=0xfe000000u|g.y;
    hit=true;
    if(all(uv>=vec2f(0)) && all(uv<=vec2f(1))){
      let bin=min(vec2u(uv*f32(p.side)),vec2u(p.side-1u));
      atomicAdd(&grid[1u+(j*p.side+bin.y)*p.side+bin.x],1u);
    }
  }
  if(hit){atomicAdd(&grid[0],1u);}
}

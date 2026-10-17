# 使い方: python3 gen.py measure.json  → table.ts(テーブル本体) と gen.log 相当の集計を標準出力に出す
import json, statistics, sys
raw=open(sys.argv[1] if len(sys.argv) > 1 else 'measure.json').read()
d=json.loads(raw)
if isinstance(d,str): d=json.loads(d)
res=d['results']; errs=d['errors']
print("fonts",len(res),"errors",errs)

CAT_TS={'punct':'punctuation','dqOpen':'doubleQuoteOpen','dqClose':'doubleQuoteClose','small':'smallKana',
 'cornerOpen':'cornerBracketOpen','colon':'colon','cornerClose':'cornerBracketClose','parenOpen':'bracketOpen',
 'parenClose':'bracketClose','prolonged':'prolongedSound','ellipsis':'ellipsis','dash':'dash','wavy':'dash','wave':'wave'}
DEFAULT={'punctuation':(0.6,-0.6),'doubleQuoteOpen':(0.5,0.5),'doubleQuoteClose':(-0.4,-0.4),'smallKana':(0.1,-0.1),
 'cornerBracketOpen':(0.2,0.3),'cornerBracketClose':(0.1,-0.1),'colon':(0.2,0.3),'bracketOpen':(0.15,0.15),'bracketClose':(0.15,0.15),
 'prolongedSound':(-0.1,0.1),'ellipsis':(-0.1,0.1),'dash':(-0.1,0.1),'wave':(0.1,0.1)}
# スタイル差分(源暎アンチックでの手調整分)は適用しない: 全カテゴリともフォントの縦書き字形の位置(標準)に合わせる
APPLY_STYLE_DELTA=False
ORDER=['punctuation','doubleQuoteOpen','doubleQuoteClose','smallKana','cornerBracketOpen','cornerBracketClose','colon','bracketOpen','bracketClose','prolongedSound','ellipsis','dash','wave']
BASE='源暎アンチック'
THRESH=0.2


UPRIGHT_CATS={'punct','small'}          # 横書き字形と同一位置なら vert 無し
FLIP_CATS={'dqOpen','dqClose'}          # x反転して描くので、x符号反転した位置と比較
WIDE_CATS={'cornerOpen','cornerClose','parenOpen','parenClose'}  # vert字形は横長
TALL_CATS={'prolonged','ellipsis','dash','wavy','wave'}          # vert字形は縦長
SANITY=0.25

ANGLE_CHARS={'＜','＞'}
def has_vert(v):
    cat=v['cat']; ref=v['refRel']; can=v['canRel']; x0,y0,x1,y1=v['ref']
    w=x1-x0; h=y1-y0
    # 半角幅の字形はプロポーショナルフォントで、縦方向の送りも全角でない可能性が高く基準にならない
    if v['cw'] < 75 and cat not in ('punct','small'):
        return False
    if cat in UPRIGHT_CATS:
        return abs(ref[0]-can[0])>0.03 or abs(ref[1]-can[1])>0.03
    if cat in FLIP_CATS:
        return abs(ref[0]+can[0])>0.03 or abs(ref[1]-can[1])>0.03
    if cat in WIDE_CATS:
        if ref is not None and v.get('ch') in ANGLE_CHARS: return True
        return w>h
    if cat in TALL_CATS:
        return h>w
    return True  # colon, ＜＞ など: 判定不能

chars=[c for c in res[BASE]['chars']]
median={}
for c in chars:
    vals=[dict(res[f]['chars'][c],ch=c) for f in res if c in res[f]['chars'] and not res[f]['chars'][c].get('missing')]
    vals=[v for v in vals if has_vert(v)]
    median[c]=(statistics.median([v['refRel'][0] for v in vals]),statistics.median([v['refRel'][1] for v in vals]), len(vals))

subs={}
computed={}
for f,r in res.items():
    cats={}
    for c,v in r['chars'].items():
        if v.get('missing'):
            subs.setdefault(f,[]).append(c+'(missing)'); continue
        ref=list(v['refRel']); can=v['canRel']; med=median[c]
        if not has_vert(dict(v,ch=c)):
            ref=[med[0],med[1]]; subs.setdefault(f,[]).append(c+'(novert)')
        else:
            tag=''
            if abs(ref[0]-med[0])>SANITY: ref[0]=med[0]; tag+='x'
            if abs(ref[1]-med[1])>SANITY: ref[1]=med[1]; tag+='y'
            if tag: subs.setdefault(f,[]).append(c+'(dev'+tag+')')
        ax=ref[0]-can[0]; ay=ref[1]-can[1]
        cats.setdefault(CAT_TS[v['cat']],[]).append((ax,ay))
    computed[f]={k:(sum(a for a,b in v)/len(v), sum(b for a,b in v)/len(v)) for k,v in cats.items()}
print("medians (refRel, n):")
for c in chars: print("  %s %+.2f %+.2f n=%d"%(c,*median[c]))

delta={k:((DEFAULT[k][0]-computed[BASE][k][0]),(DEFAULT[k][1]-computed[BASE][k][1])) if APPLY_STYLE_DELTA else (0,0) for k in ORDER}
print("style delta (default - measured base):")
for k in ORDER: print("  %-20s %+.3f %+.3f"%(k,*delta[k]))

final={}
for f in res:
    final[f]={}
    for k in ORDER:
        if k not in computed[f]:
            final[f][k]=DEFAULT[k]; subs.setdefault(f,[]).append(k+'(default)'); continue
        ax=computed[f][k][0]+delta[k][0]; ay=computed[f][k][1]+delta[k][1]
        final[f][k]=(round(ax+0.0,2)+0.0, round(ay+0.0,2)+0.0)

print("\nsubstitutions (median used):")
for f,v in subs.items(): print("  %-24s %s"%(f," ".join(v)))

# print table
print("\n%-24s"%"font"+"".join("%-13s"%k[:12] for k in ORDER))
for f in res:
    print("%-24s"%f[:23]+"".join("%-13s"%("%+.2f,%+.2f"%final[f][k]) for k in ORDER))

def fmt(v):
    s="%.2f"%v
    if s=="-0.00": s="0.00"
    return s
lines=["export const verticalGlyphAdjustTable: Record<string, VerticalGlyphAdjust> = {"]
for f in res:
    lines.append('  "%s": {'%f)
    for k in ORDER:
        lines.append('    %s: [%s, %s],'%(k,fmt(final[f][k][0]),fmt(final[f][k][1])))
    lines.append('  },')
lines.append("};")

# テーブルに無いフォント用の推定係数: 文字ごと・軸ごとに「縦書き字形のインク中心 = a + b * 回転後の横書き字形のインク中心」を最小二乗で当てはめる
# (vert字形を持ち、中央値から外れていないサンプルのみ使う)
def linfit(xs,ys):
    n=len(xs); mx=sum(xs)/n; my=sum(ys)/n
    vx=sum((x-mx)**2 for x in xs)
    b=sum((x-mx)*(y-my) for x,y in zip(xs,ys))/vx if vx>1e-9 else 0.0
    return my-b*mx,b
CENTER_X_CHARS='ー…―〰～〜'
print("\nestimator (a, b per axis, n):")
lines.append("")
lines.append("export const verticalGlyphEstimator: Record<string, [number, number, number, number]> = {")
for c in chars:
    vals=[res[f]['chars'][c] for f in res if c in res[f]['chars'] and not res[f]['chars'][c].get('missing')]
    vals=[v for v in vals if has_vert(dict(v,ch=c)) and abs(v['refRel'][0]-median[c][0])<=SANITY and abs(v['refRel'][1]-median[c][1])<=SANITY]
    if c in CENTER_X_CHARS:
        # 回転して描く線状の記号は、vert字形が横書き字形を回転しただけのフォントが多く、線形だとその偏り(点が低いと左寄り)まで学習して
        # 未知フォントで列の外へ外挿することがある。x は列の中央に固定する
        # (典型位置=中央値は -0.05〜-0.07em 左寄りだが、字幅の狭いプロポーショナルフォントでは左にずれて見える)
        ax,bx=0.0,0.0
    else:
        ax,bx=linfit([v['canRel'][0] for v in vals],[v['refRel'][0] for v in vals])
    ay,by=linfit([v['canRel'][1] for v in vals],[v['refRel'][1] for v in vals])
    print("  %s x: %+.3f %+.3f  y: %+.3f %+.3f  n=%d"%(c,ax,bx,ay,by,len(vals)))
    lines.append('  "%s": [%s],'%(c,", ".join(("%.3f"%v).replace("-0.000","0.000") for v in (ax,bx,ay,by))))
lines.append("};")

# かぎ括弧は始め・終わりの対で x を推定する。vert字形はデザインの高さに関わらず列の中心をはさんで対称に置かれるが、
# 横書き字形を回転した位置は字形全体が低い(高い)フォントで両方とも左(右)にずれる。対の差(広がり)だけを入力にすると
# そのずれが打ち消される。始め括弧の x = a + b * (回転後の始め括弧 x - 終わり括弧 x) / 2、終わり括弧はその符号反転
PAIRS=[('「','」'),('『','』')]
print("\nbracket pair estimator (a, b, n):")
lines.append("")
lines.append("export const verticalBracketPairEstimator: Record<string, [number, number]> = {")
def pair_ok(v,c):
    return not v.get('missing') and has_vert(dict(v,ch=c)) and abs(v['refRel'][0]-median[c][0])<=SANITY and abs(v['refRel'][1]-median[c][1])<=SANITY
for o,c in PAIRS:
    fs=[f for f in res if o in res[f]['chars'] and c in res[f]['chars'] and pair_ok(res[f]['chars'][o],o) and pair_ok(res[f]['chars'][c],c)]
    a,b=linfit([(res[f]['chars'][o]['canRel'][0]-res[f]['chars'][c]['canRel'][0])/2 for f in fs],
               [(res[f]['chars'][o]['refRel'][0]-res[f]['chars'][c]['refRel'][0])/2 for f in fs])
    print("  %s%s %+.3f %+.3f n=%d"%(o,c,a,b,len(fs)))
    lines.append('  "%s%s": [%s],'%(o,c,", ".join(("%.3f"%v).replace("-0.000","0.000") for v in (a,b))))
lines.append("};")
open('table.ts','w').write("\n".join(lines)+"\n")

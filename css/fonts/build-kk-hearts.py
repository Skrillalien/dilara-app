from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.transformPen import TransformPen
from fontTools.colorLib.builder import buildCOLR
import pathops
t=TTFont('kk-hearts.woff2'); colr=t['COLR'].table
for tag in ('vhea','vmtx','GSUB'):
    if tag in t: del t[tag]
gs=t.getGlyphSet(); glyf=t['glyf']; hm=t['hmtx'].metrics
order=list(t.getGlyphOrder()); n=[0]; newg={}
def walk(p, tf, out):
    if p.Format==1:
        for i in range(p.FirstLayerIndex,p.FirstLayerIndex+p.NumLayers): walk(colr.LayerList.Paint[i], tf, out)
    elif p.Format==12:
        a=p.Transform; B=(a.xx,a.yx,a.xy,a.yy,a.dx,a.dy); A=tf
        walk(p.Paint,(A[0]*B[0]+A[2]*B[1], A[1]*B[0]+A[3]*B[1], A[0]*B[2]+A[2]*B[3], A[1]*B[2]+A[3]*B[3], A[0]*B[4]+A[2]*B[5]+A[4], A[1]*B[4]+A[3]*B[5]+A[5]), out)
    elif p.Format==10:
        name=f'L{n[0]}'; n[0]+=1
        path=pathops.Path(); gs[p.Glyph].draw(TransformPen(path.getPen(glyphSet=gs), tf))
        if out:  # alttaki kalp şekliyle kesiştir (taşan gölge kalmasın)
            path=pathops.op(path, out[0][2], pathops.PathOp.INTERSECTION)
        pen=TTGlyphPen(gs); path.draw(pen)
        newg[name]=(pen.glyph(), hm[p.Glyph][0])
        out.append((name, p.Paint.PaletteIndex, path))
    else: raise Exception(p.Format)
cg={}
for r in colr.BaseGlyphList.BaseGlyphPaintRecord:
    out=[]; walk(r.Paint,(1,0,0,1,0,0),out); cg[r.BaseGlyph]=[(a,b) for k,(a,b,_) in enumerate(out) if k not in (1,2)]
for name,(g,adv) in newg.items():
    glyf.glyphs[name]=g; hm[name]=(adv,0); order.append(name)
t.setGlyphOrder(order); glyf.glyphOrder=order
for name in newg: glyf[name].recalcBounds(glyf)
t['maxp'].numGlyphs=len(order)
t['COLR']=buildCOLR(cg, version=0)
t.flavor='woff2'; t.save('kk-hearts-v0.woff2')
t2=TTFont('kk-hearts-v0.woff2'); print(t2['COLR'].version, {k:len(v) for k,v in t2['COLR'].ColorLayers.items()})

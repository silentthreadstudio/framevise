"""Two halves of a stereograph become a straight pair with distances. framevise python stereo.py card.jpg <out folder> <x> <y> <width> <height> <x of the right half> [least shift, -8] [most shift, 90]
x, y, width and height of the left half in pixels of the file. The last two: how many pixels things may be shifted between the halves. Needs numpy, scipy, ffmpeg."""
import os, subprocess as sp_, sys, numpy as np
from scipy import ndimage as nd
from scipy.signal import fftconvolve
if len(sys.argv) < 8: sys.exit(__doc__)
src, name = sys.argv[1:3]; X, Y, WD, HT, RX = map(int, sys.argv[3:8]); os.makedirs(name, exist_ok=True)
C = dict(L=(X, Y, WD, HT), rx=RX, off=0, dmin=int(sys.argv[8]) if len(sys.argv) > 8 else -8, dmax=int(sys.argv[9]) if len(sys.argv) > 9 else 90)
def ff(*a, data=None): return sp_.run(['ffmpeg', '-v', 'error', '-y', *a], input=data, stdout=sp_.PIPE, check=True).stdout
def read(p):  # width and height as ffmpeg gives them, after the turn a camera wrote into the file
    b = ff('-i', p, '-frames:v', '1', '-c:v', 'ppm', '-pix_fmt', 'rgb24', '-f', 'image2pipe', '-'); _, wh, _, px = b.split(b'\n', 3); W, H = map(int, wh.split()); return np.frombuffer(px, 'u1').reshape(H, W, 3)
def save(a, p): ff('-f', 'rawvideo', '-pix_fmt', 'rgb24' if a.ndim == 3 else 'gray', '-s', f'{a.shape[1]}x{a.shape[0]}', '-i', '-', '-frames:v', '1', '-q:v', '2', p, data=a.astype('u1').tobytes())
im = read(src).astype(np.float32)
x0,y0,w,h = C['L']; L = im[y0:y0+h, x0:x0+w]
G = im.mean(2); 
def hp(a): return a - nd.gaussian_filter(a, 12)
g = hp(G)
# 1. find matching points: patch search around the expected place
pts=[]; P=24
for y in range(y0+140, y0+h-60, 70):
    for x in range(x0+60, x0+w-60, 60):
        a=g[y-P:y+P+1, x-P:x+P+1]; 
        if a.std()<9: continue
        best=(-1,)
        X0=x+C['rx']-x0-110; 
        R=g[y-P-45:y+P+46, X0-P:X0+170+P]
        # NCC through fft
        k=(a-a.mean())/a.std(); n=k.size
        num=fftconvolve(R,k[::-1,::-1],mode='valid')
        m=nd.uniform_filter(R,(2*P+1,2*P+1))[P:-P,P:-P]; s=np.sqrt(np.maximum(nd.uniform_filter(R*R,(2*P+1,2*P+1))[P:-P,P:-P]-m*m,1))
        c=num/n/s; j=np.unravel_index(c.argmax(),c.shape)
        if c[j]>.72 and 0<j[0]<90 and 0<j[1]<c.shape[1]-1: pts.append((x-x0,y-y0,X0+j[1]-x0,y-45+j[0]-y0,c[j]))
pts=np.array(pts); print(len(pts),'points; dx',np.percentile(pts[:,2]-pts[:,0],[2,25,50,75,98]),'dy',np.percentile(pts[:,3]-pts[:,1],[2,50,98]))
# 2. vertical straightening of the right half: yR = a*xR + b*y + c*xR*y + d  (as function of left row)
A=np.c_[pts[:,2],pts[:,1],pts[:,2]*pts[:,1]/1000,np.ones(len(pts))]; keep=np.ones(len(pts),bool)
for _ in range(6):
    s,*_r=np.linalg.lstsq(A[keep],pts[keep,3],rcond=None); r=pts[:,3]-A@s; keep=np.abs(r)<max(2.5,2.5*np.median(np.abs(r)))
print('kept',keep.sum(),'rest error px',np.abs(r[keep]).mean()); 
# far = largest dx. put far to zero disparity
dx=(pts[:,2]-pts[:,0])[keep]; far=np.percentile(dx,97); print('far',far,'near',np.percentile(dx,2))
yy,xx=np.mgrid[0:h,0:w].astype(np.float32); XR=xx+far; YR=s[0]*XR+s[1]*yy+s[2]*XR*yy/1000+s[3]
R=np.stack([nd.map_coordinates(im[...,c],[YR+y0,XR+x0],order=1,mode='nearest') for c in range(3)],2)
# equal brightness
for c in range(3): R[...,c]=(R[...,c]-R[...,c].mean())/R[...,c].std()*L[...,c].std()+L[...,c].mean()
R=R.clip(0,255)
# 3. distance: left x matches right x-d , d>=0 near
S=2; l=nd.zoom(L.mean(2),1/S,order=1); r=nd.zoom(R.mean(2),1/S,order=1); H,W=l.shape
def census(a):
    out=[]
    for dy in range(-3,4):
        for dx in range(-4,5):
            if (dy or dx) and (dx+dy)%2==0: out.append((np.roll(a,(dy,dx),(0,1))>a+0))
    return np.array(out)
def sgm(a,b,sign,P1=1.2,P2=9):
    D=np.arange(C['dmin']//S,C['dmax']//S+1); ca,cb=census(nd.gaussian_filter(a,.7)),census(nd.gaussian_filter(b,.7)); cost=np.zeros((H,W,len(D)),np.float32)
    for i,d in enumerate(D):
        m=(ca!=np.roll(cb,sign*d,2)).sum(0).astype(np.float32); cost[...,i]=nd.uniform_filter(m,3)
    tot=np.zeros_like(cost)
    def run(cst,ax,rev,diag=0):
        c=np.moveaxis(cst,ax,0); c=c[::-1] if rev else c; o=np.empty_like(c); o[0]=c[0]
        ga=np.moveaxis(a,ax,0); ga=ga[::-1] if rev else ga
        for i in range(1,len(c)):
            p=o[i-1]; gp=ga[i-1]
            if diag: p=np.roll(p,diag,0); gp=np.roll(gp,diag,0)
            mn=p.min(1,keepdims=True); p2=np.maximum(P2/(1+np.abs(ga[i]-gp)/12),P1+.5)[:,None]
            up=np.pad(p,((0,0),(1,1)),constant_values=1e9)
            o[i]=c[i]+np.minimum(np.minimum(p,mn+p2),np.minimum(up[:,:-2],up[:,2:])+P1)-mn
        o=o[::-1] if rev else o; return np.moveaxis(o,0,ax)
    for ax in(0,1):
        for rev in(0,1):
            tot+=run(cost,ax,rev)
            tot+=run(cost,0,rev,1 if ax else -1)
    i=tot.argmin(2); I=np.clip(i,1,len(D)-2); t=lambda k:np.take_along_axis(tot,(I+k)[...,None],2)[...,0]
    sub=(t(-1)-t(1))/(2*(t(-1)+t(1)-2*t(0))+1e-6); return (D[I]+sub.clip(-.5,.5))*S
dl=sgm(l,r,1); dr=sgm(r,l,-1)
ys,xs=np.mgrid[0:H,0:W]
def check(a,b,sign): 
    q=b[ys,np.clip(np.round(xs-sign*a/S).astype(int),0,W-1)]; return np.abs(a-q)<3.2
def fill(d,ok,a,sign):
    # throw away small islands, then let the sure distances flow over the unsure places, stopping at edges of the picture
    import scipy.sparse as sp; from scipy.sparse.linalg import cg
    ok=ok.copy(); q=np.round(nd.median_filter(d,5)/3).astype(int)
    for v in np.unique(q):
        lab,n=nd.label(np.abs(q-v)<=1); 
        if n: size=nd.sum(np.ones_like(lab),lab,range(1,n+1)); small=np.r_[False,size<260][lab]; ok&=~(small&(q==v))
    ok&=np.abs(d-nd.median_filter(d,9))<4
    c=(ok*1.0*np.minimum(1,nd.uniform_filter(ok*1.0,9)*1.3)).ravel()+1e-5; I=nd.gaussian_filter(a,.8); n=H*W; idx=np.arange(n).reshape(H,W); rows=[];cols=[];val=[]
    lam=3.0
    for (p,q2,g) in ((idx[:,:-1],idx[:,1:],I[:,1:]-I[:,:-1]),(idx[:-1],idx[1:],I[1:]-I[:-1])):
        w_=(lam/(1+(np.abs(g)/3)**2)+.002).ravel(); p,q2=p.ravel(),q2.ravel(); rows+=[p,q2]; cols+=[q2,p]; val+=[-w_,-w_]
    r_,c_,v_=map(np.concatenate,(rows,cols,val)); M_=sp.csr_matrix((v_,(r_,c_)),(n,n)); M_=M_+sp.diags(c-np.asarray(M_.sum(1)).ravel())
    back=np.percentile(d[ok],12); b_=c*np.where(ok,d,back).ravel(); x0_=np.where(ok,d,nd.uniform_filter(np.where(ok,d,back),31)).ravel()
    x_,info=cg(M_,b_,x0=x0_,rtol=1e-4,maxiter=1500,M=sp.diags(1/M_.diagonal())); print('kept',ok.mean(),info); return x_.reshape(H,W)
okl,okr=check(dl,dr,1),check(dr,dl,-1); print('agree',okl.mean(),okr.mean())
Dl,Dr=fill(dl,okl,l,1),fill(dr,okr,r,-1)
print('d range',np.percentile(Dl,[1,50,99]))
M=C['dmax']
save(L, f'{name}/L.jpg'); save(R, f'{name}/R.jpg')
for n,d in(('DL',Dl),('DR',Dr)): save(((d-C['dmin'])/(M-C['dmin'])*255).clip(0,255), f'{name}/{n}.png')
each=''.join(f'[{i}]scale=560:-2,format=rgb24[{k}];' for i,k in enumerate('abc'))
ff(*[x for n in('L.jpg','R.jpg','DL.png') for x in('-i',f'{name}/{n}')], '-filter_complex', each+'[a][b][c]hstack=3', '-frames:v', '1', f'{name}/look.png')

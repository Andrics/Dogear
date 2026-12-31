# Lists what the app downloads, with sizes and hashes.
import hashlib, io, urllib.request as u, zipfile, struct
R='https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/'
def get(x): return u.urlopen(u.Request(x,headers={'User-Agent':'files'})).read()
h=lambda b:hashlib.sha256(b).hexdigest()
for n in ['sherpa-onnx-static-link-onnxruntime-2.0.4.aar','sherpa-onnx-2.0.4.aar']:
    b=get(R+n); print('AAR',n,len(b),h(b)); z=zipfile.ZipFile(io.BytesIO(b))
    for i in z.infolist():
        off=i.header_offset; nl,el=struct.unpack('<HH',b[off+26:off+30]); a=off+30+nl+el
        if i.filename.endswith('.so'): print('  ',i.filename,'method',i.compress_type,'at',a,'packed',i.compress_size,h(b[a:a+i.compress_size]),'size',i.file_size,h(z.read(i)))
for x in ['https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.int8.onnx',
 'https://registry.npmjs.org/sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-2.0.4.tgz','https://registry.npmjs.org/sherpa-onnx-linux-x64/-/sherpa-onnx-linux-x64-2.0.4.tgz',
 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/1b9656b62082e659d631466eedad15e7fa75b2e0/tokens.txt',
 'https://huggingface.co/csukuangfj/sherpa-onnx-whisper-turbo/resolve/2ca6ff69fc878651b770880507669577ac41c2ff/turbo-tokens.txt',
 'https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/8f3c18b358db4d1f2fc1eae49d75cd20989e4309/small-tokens.txt',
 *['https://huggingface.co/csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/resolve/68818b2313fe77bd06f6a7c5068ff3ef59d02b8a/tokenizer/'+f for f in ['merges.txt','vocab.json','tokenizer_config.json']]]:
    b=get(x); print('FILE',len(b),h(b),x)
r=u.urlopen(u.Request('https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/8f3c18b358db4d1f2fc1eae49d75cd20989e4309/small-encoder.int8.onnx',headers={'Range':'bytes=100-199'})); print('RANGE hf',r.status,len(r.read()))
r=u.urlopen(u.Request(R+'sherpa-onnx-2.0.4.aar',headers={'Range':'bytes=100-199'})); print('RANGE gh',r.status,len(r.read()))

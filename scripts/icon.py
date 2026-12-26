"""Render the original two-beam mark as a square RGB icon without build dependencies."""
from pathlib import Path
import struct
import sys
import zlib

def chunk(tag, data):
    return struct.pack(">I",len(data))+tag+data+struct.pack(">I",zlib.crc32(tag+data))

def image(size):
    rows = []
    for y in range(size):
        row = bytearray([0])
        v = (y+.5)*108/size
        for x in range(size):
            u=(x+.5)*108/size
            a=u+(v-27)*15/54
            on=27<=v<81 and 44<=a<61 or 48<=v<81 and 64<=u+(v-48)*9/33<81
            if on:
                row.extend((193,245,130))
            else:
                row.extend((23,29,32))
        rows.append(row)
    return b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">2I5B",size,size,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(b"".join(rows)))+chunk(b"IEND",b"")

if __name__=="__main__":
    folder=Path(sys.argv[1])
    folder.mkdir(exist_ok=True,parents=True)
    for size in [16,32,128,256,512]:
        for scale in [1,2]:
            (folder/f"icon_{size}x{size}{'@2x' if scale==2 else ''}.png").write_bytes(image(size*scale))

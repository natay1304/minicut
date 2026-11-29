"""Воркер маски: читает с stdin сырые кадры RGB (w*h*3 байт), пишет в stdout маску человека (w*h байт, 0..255).

Запуск: python matte.py WIDTH HEIGHT MODEL. Модель берётся из U2NET_HOME (папка minicut).
Нужен только для minicut: сам редактор общается с ним через пайпы ffmpeg, см. src/matte/engine.js.
"""
import sys


def read_exact(stream, size):
    chunks = []
    left = size
    while left > 0:
        chunk = stream.read(left)
        if not chunk:
            break
        chunks.append(chunk)
        left -= len(chunk)
    return b"".join(chunks)


def main():
    width, height, model = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
    import numpy as np
    from PIL import Image
    from rembg import new_session, remove

    session = new_session(model)
    frame_size = width * height * 3
    stdin, stdout = sys.stdin.buffer, sys.stdout.buffer
    while True:
        raw = read_exact(stdin, frame_size)
        if len(raw) < frame_size:
            break
        image = Image.frombuffer("RGB", (width, height), raw, "raw", "RGB", 0, 1)
        mask = remove(image, session=session, only_mask=True, post_process_mask=True)
        stdout.write(np.asarray(mask.convert("L"), dtype=np.uint8).tobytes())
        stdout.flush()


if __name__ == "__main__":
    main()

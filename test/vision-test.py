# -*- coding: utf-8 -*-
"""Vision smoke test through the plugin router. Usage: python vision-test.py <image> <model> [baseUrl] [prompt]"""
import base64, json, sys, time, urllib.request

img_path = sys.argv[1]
model = sys.argv[2]
base = sys.argv[3] if len(sys.argv) > 3 else "http://127.0.0.1:8099"
prompt = sys.argv[4] if len(sys.argv) > 4 else "这张截图左上角的标题是什么？只回答标题。"

with open(img_path, "rb") as fh:
    data = base64.b64encode(fh.read()).decode()
mime = "image/png" if img_path.lower().endswith(".png") else "image/jpeg"
payload = {
    "model": model,
    "messages": [
        {"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": "data:%s;base64,%s" % (mime, data)}},
            {"type": "text", "text": prompt},
        ]},
    ],
    "stream": False,
    "max_tokens": 48,
    "temperature": 0.3,
    "chat_template_kwargs": {"enable_thinking": False},
}
req = urllib.request.Request(base + "/v1/chat/completions", data=json.dumps(payload).encode("utf-8"),
                             headers={"Content-Type": "application/json"}, method="POST")
t0 = time.time()
with urllib.request.urlopen(req, timeout=900) as r:
    j = json.loads(r.read().decode("utf-8"))
print("elapsed=%.1fs" % (time.time() - t0))
print("reply:", j["choices"][0]["message"].get("content"))
print("timings:", json.dumps(j.get("timings", {}), ensure_ascii=False)[:300])

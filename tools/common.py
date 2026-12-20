"""資料更新腳本共用的路徑與讀寫。ROOT＝網站根目錄，RAW＝下載的原始資料（不進 git）。"""
import json, os

ROOT = os.environ.get('BD2_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.environ.get('BD2_RAW') or os.path.join(ROOT, 'raw')

def load_json(p):
    with open(p, encoding='utf-8') as f: return json.load(f)

def save_json(p, data, pretty=False):
    with open(p, 'w', encoding='utf-8') as f:
        if pretty: json.dump(data, f, ensure_ascii=False, indent=1)
        else: json.dump(data, f, ensure_ascii=False, separators=(',', ':'))

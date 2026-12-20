import os
import json
import hashlib
import urllib.request
import urllib.parse
from pathlib import Path
from datetime import date

# 공공데이터 API 설정
API_URL = (
    "https://api.data.go.kr/openapi/"
    "tn_pubr_public_electr_whlchairhgh_spdchrgr_api"
)

API_KEY = os.environ.get("WHEELCHAIR_SECRET_KEY")

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_FILE = BASE_DIR / "data" / "stations.json"
EXCLUDED_FILE = BASE_DIR / "data" / "excluded_stations.json"

def request_api(page_no):
    """공공데이터 API 요청"""

    params = {
        "serviceKey": API_KEY,
        "pageNo": page_no,
        "numOfRows": 1000,
        "type": "json",
    }

    url = API_URL + "?" + urllib.parse.urlencode(params)

    req = urllib.request.Request(
        url,
        headers={"User-Agent": "YeongtongWheelchairGuide/1.0"}
    )

    with urllib.request.urlopen(req, timeout=30) as response:
        return json.loads(response.read().decode("utf-8-sig"))

def get_api_body(data):
    """API 응답 구조 확인"""

    current = data

    for key in ("response", "body"):
        if isinstance(current, dict) and key in current:
            current = current[key]

    return current

def get_items(body):
    """충전소 목록 추출"""

    if not isinstance(body, dict):
        raise ValueError("API 응답 형식이 올바르지 않습니다.")

    items = body.get("items", [])

    if isinstance(items, dict):
        items = items.get("item", [])

    if items is None:
        return []

    if isinstance(items, dict):
        return [items]

    if isinstance(items, list):
        return items

    raise ValueError("충전소 목록을 읽을 수 없습니다.")

def fetch_all_stations():
    """전국 충전소 데이터 전체 조회"""

    if not API_KEY:
        raise RuntimeError("API 인증키가 설정되지 않았습니다.")

    all_items = []
    page_no = 1
    total_count = None

    while True:
        data = request_api(page_no)

        body = get_api_body(data)

        header = data.get("response", {}).get("header", {})

        result_code = str(header.get("resultCode", "00"))

        if result_code not in ("00", "0"):
            raise RuntimeError(
                f"API 오류: {result_code} "
                f"{header.get('resultMsg', '')}"
            )

        items = get_items(body)

        if total_count is None:
            total_count = int(body.get("totalCount", 0))

        all_items.extend(items)

        print(
            f"전국 데이터 조회: "
            f"{len(all_items)} / {total_count}"
        )

        if not items:
            break

        if total_count and len(all_items) >= total_count:
            break

        if len(items) < 1000:
            break

        page_no += 1

    if not all_items:
        raise RuntimeError("전국 충전소 데이터가 비어 있습니다.")

    return all_items

def is_yeongtong(item):
    """경기도 수원시 영통구 데이터만 선택"""

    sido = str(item.get("ctprvnNm", "")).strip()
    sigungu = str(item.get("signguNm", "")).strip()

    address = (
        str(item.get("rdnmadr", "")) + " " +
        str(item.get("lnmadr", ""))
    )

    return (
        "경기도" in sido
        and (
            "영통구" in sigungu
            or "수원시 영통구" in address
        )
    )

def load_excluded_stations():
    """자동 업데이트에서 제외할 충전소 목록 읽기"""

    with open(EXCLUDED_FILE, "r", encoding="utf-8") as f:
        exclusions = json.load(f)

    if not isinstance(exclusions, list):
        raise ValueError("제외 목록 파일 형식이 올바르지 않습니다.")

    excluded_pairs = set()

    for station in exclusions:
        name = str(station.get("name", "")).strip()
        address = str(station.get("address", "")).strip()

        if name and address:
            excluded_pairs.add((name, address))

    return excluded_pairs

def make_key(name, address, installation):
    """시설을 식별하는 고유 키"""

    text = f"{name}|{address}|{installation}"

    return hashlib.sha1(
        text.encode("utf-8")
    ).hexdigest()[:12]

def convert_station(item, old_station=None):
    """API 데이터를 기존 웹앱 형식으로 변환"""

    name = str(item.get("fcltyNm", "")).strip()

    address = (
        str(item.get("rdnmadr", "")).strip()
        or str(item.get("lnmadr", "")).strip()
    )

    installation = str(
        item.get("instlLcDesc", "")
    ).strip()

    key = make_key(name, address, installation)

    lat_raw = str(item.get("latitude") or "").strip()
    lon_raw = str(item.get("longitude") or "").strip()
    
    if not lat_raw or not lon_raw:
        raise ValueError(f"좌표 누락: {name}")
    
    lat = float(lat_raw)
    lon = float(lon_raw)
    
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError(f"좌표 오류: {name}")

    if not name or not address:
        raise ValueError("시설명 또는 주소가 누락되었습니다.")

    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError(f"좌표 오류: {name}")

    station = {
        "id": old_station["id"] if old_station else f"yeongtong-{key}",
        "name": name,
        "address": address,
        "lat": lat,
        "lon": lon,
        "installation": installation,

        "weekday": {
            "start": item.get("weekdayOperOpenHhmm", ""),
            "end": item.get("weekdayOperColseHhmm", "")
        },

        "saturday": {
            "start": item.get("satOperOperOpenHhmm", ""),
            "end": item.get("satOperCloseHhmm", "")
        },

        "holiday": {
            "start": item.get("holidayOperOpenHhmm", ""),
            "end": item.get("holidayCloseOpenHhmm", "")
        },

        "simultaneousUse": int(
            item.get("smtmUseCo") or 0
        ),

        "air": item.get("airInjectorYn", ""),
        "phoneCharging": item.get("moblphonChrstnYn", ""),
        "manager": item.get("institutionNm", ""),
        "phone": item.get("institutionPhoneNumber", ""),
        "dataDate": item.get("referenceDate", ""),

        # 기존 사진 정보 보존
        "photo": old_station.get("photo") if old_station else None,
        "photoNote": old_station.get("photoNote") if old_station else None
    }

    return station

def main():
    print("전동휠체어 충전소 자동 업데이트 시작")

    # 기존 데이터 읽기
    with open(DATA_FILE, "r", encoding="utf-8") as f:
        old_data = json.load(f)

    old_map = {}

    for station in old_data:
        key = make_key(
            station["name"],
            station["address"],
            station.get("installation", "")
        )
        old_map.setdefault(key, []).append(station)

    # 전국 데이터 가져오기
    all_items = fetch_all_stations()

    # 영통구 데이터 필터링
    filtered = [
        item for item in all_items
        if is_yeongtong(item)
    ]

    if len(filtered) < max(1, len(old_data) // 2):
        raise RuntimeError(
            f"영통구 데이터가 비정상적으로 적습니다: "
            f"{len(filtered)}개. 기존 파일을 유지합니다."
        )

    excluded_pairs = load_excluded_stations()
    
    update_items = []
    
    for item in filtered:
        name = str(item.get("fcltyNm", "")).strip()
    
        address = (
            str(item.get("rdnmadr", "")).strip()
            or str(item.get("lnmadr", "")).strip()
        )
    
        if (name, address) not in excluded_pairs:
            update_items.append(item)
    
    print(f"자동 제외된 충전소: {len(filtered) - len(update_items)}개")
    
    new_data = []
    
    for item in update_items:

    # 기존 파일을 마지막까지 보존하고 새 파일로 교체
    temp_file = DATA_FILE.with_suffix(".tmp")

    with open(temp_file, "w", encoding="utf-8") as f:
        json.dump(
            new_data,
            f,
            ensure_ascii=False,
            indent=2
        )

    temp_file.replace(DATA_FILE)

    print("자동 업데이트 완료")
    print(f"영통구 충전소: {len(new_data)}개")

if __name__ == "__main__":
    main()

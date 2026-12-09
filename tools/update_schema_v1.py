"""스키마의 루트 정의를 (스템, 꺾임 목록) 구조로 바꾼다. 한 번 실행하는 마이그레이션 스크립트."""
import json

p = "schema/play.schema.json"
s = json.load(open(p, encoding="utf-8"))
s["title"] = "Play (draft v1)"
d = s["$defs"]
d["routeShape"] = {
    "type": "object",
    "description": "루트의 모양. 스템을 달린 뒤 꺾임을 순서대로 실행한다. 방향 각도는 정면(공격 방향)이 0, 바깥(사이드라인 쪽)이 +, 안쪽이 -, 뒤로 돌아오면 ±180에 가깝다.",
    "required": ["stem"],
    "properties": {
        "stem": {
            "type": "object",
            "required": ["depth"],
            "properties": {
                "depth": {"type": "number", "description": "첫 꺾임까지의 깊이(야드). 꺾임이 없으면 계속 달린다."},
                "directionDeg": {"type": "number", "minimum": -90, "maximum": 90, "default": 0}
            }
        },
        "breaks": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["directionDeg"],
                "properties": {
                    "directionDeg": {"type": "number", "minimum": -180, "maximum": 180},
                    "length": {"type": "number", "exclusiveMinimum": 0, "description": "다음 꺾임까지 달리는 거리(야드). 마지막 꺾임에서 생략하면 계속 달린다."},
                    "settle": {"type": "boolean", "default": False, "description": "꺾은 뒤 멈춰서 QB를 본다 (hitch, curl)."}
                }
            }
        }
    }
}
d["route"] = {
    "type": "object",
    "required": ["kind", "shape"],
    "properties": {
        "kind": {"const": "route"},
        "label": {"type": "string", "description": "표시용 이름 (예: Corner). 실행에는 쓰지 않는다. 실행은 shape만 따른다."},
        "depthReference": {"enum": ["los", "alignment"], "default": "los", "description": "깊이를 재는 기준."},
        "release": {"enum": ["free", "inside", "outside"], "default": "free"},
        "shape": {"$ref": "#/$defs/routeShape"},
        "waypoints": {"type": "array", "items": {"$ref": "#/$defs/anchoredPoint"},
                      "description": "shape로 표현할 수 없는 사용자 정의 루트. 있으면 shape보다 우선한다."},
        "tempo": {"enum": ["full", "controlled"], "default": "full"},
        "options": {
            "type": "array",
            "description": "옵션 루트 분기. 조건이 맞으면 shape를 then으로 바꾼다.",
            "items": {
                "type": "object",
                "required": ["if", "then"],
                "properties": {
                    "if": {"enum": ["leverage_inside", "leverage_outside", "off_coverage", "press", "middle_open", "middle_closed"]},
                    "then": {"$ref": "#/$defs/routeShape"},
                    "label": {"type": "string"}
                }
            }
        }
    }
}
json.dump(s, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print("schema updated")

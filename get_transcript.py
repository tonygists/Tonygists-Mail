import json

log_file = "/.aistudio/artifacts/brain/2d7b9965-5d86-43ce-a0ad-d74ee6acbf71/.system_generated/logs/transcript.jsonl"

try:
    with open(log_file, "r") as f:
        for line in f:
            try:
                data = json.loads(line)
                if data.get("name") == "default_api:edit_file":
                    args = data.get("arguments", {})
                    if "processInboundEmail" in args.get("ReplacementContent", ""):
                        print(f"Found processInboundEmail in edit_file")
                elif data.get("name") == "default_api:run_command":
                    args = data.get("arguments", {})
                    if "processInboundEmail" in args.get("CommandLine", ""):
                        print(f"Found processInboundEmail in run_command")
            except Exception as e:
                pass
except Exception as e:
    print("Could not read transcript:", e)

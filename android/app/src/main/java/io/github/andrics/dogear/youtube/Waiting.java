package io.github.andrics.dogear.youtube;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * How long YouTube makes everyone wait before a video. Its answer about a video names the
 * advertisements that come before it, and it refuses the files with a 403 until those would be over,
 * or could be skipped. Dogear shows none, but it does wait.
 */
final class Waiting {

    /** Much longer than what YouTube shows before a video. */
    private static final double MOST = 180;

    private Waiting() {}

    /** In milliseconds, from the moment of the answer. */
    static long in(String answer) {
        double seconds = 0;
        try {
            JSONObject all = new JSONObject(answer);
            for (JSONObject place : objects(all.optJSONArray("adPlacements"))) {
                JSONObject ad = at(place, "adPlacementRenderer");
                JSONObject when = at(ad, "config", "adPlacementConfig");
                if (!"AD_PLACEMENT_KIND_START".equals(when.optString("kind"))) continue;
                seconds += lengthOf(at(ad, "renderer", "instreamVideoAdRenderer"));
            }
            for (JSONObject place : objects(all.optJSONArray("adSlots"))) {
                JSONObject ad = at(place, "adSlotRenderer");
                String when = at(ad, "adSlotMetadata").optString("triggerEvent");
                if (!"SLOT_TRIGGER_EVENT_BEFORE_CONTENT".equals(when)) continue;
                JSONObject content = at(
                    ad, "fulfillmentContent", "fulfilledLayout", "playerBytesAdLayoutRenderer", "renderingContent"
                );
                seconds += lengthOf(at(content, "instreamVideoAdRenderer"));
                JSONObject several = at(content, "playerBytesSequentialLayoutRenderer");
                for (JSONObject one : objects(several.optJSONArray("sequentialLayouts"))) {
                    seconds += lengthOf(
                        at(one, "playerBytesAdLayoutRenderer", "renderingContent", "instreamVideoAdRenderer")
                    );
                }
            }
        } catch (JSONException e) {
            return 0;
        }
        // A second more, as the two clocks don't start at the same moment.
        return seconds > 0 ? Math.round((Math.min(seconds, MOST) + 1) * 1000) : 0;
    }

    private static double lengthOf(JSONObject ad) {
        double skip = ad.optDouble("skipOffsetMilliseconds", -1);
        if (skip >= 0) return skip / 1000;
        for (String part : ad.optString("playerVars").split("&")) {
            if (part.matches("length_seconds=\\d{1,6}")) return Double.parseDouble(part.substring(15));
        }
        return 0;
    }

    /** What is at the end of a path, or something empty. */
    private static JSONObject at(JSONObject from, String... path) {
        JSONObject here = from;
        for (String name : path) {
            here = here.optJSONObject(name);
            if (here == null) return new JSONObject();
        }
        return here;
    }

    private static Iterable<JSONObject> objects(JSONArray list) {
        java.util.List<JSONObject> all = new java.util.ArrayList<>();
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject one = list.optJSONObject(i);
            if (one != null) all.add(one);
        }
        return all;
    }
}

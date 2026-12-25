package io.github.andrics.dogear;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;

/** Remembers where a video is, so it can be played again later without copying it. */
@CapacitorPlugin(name = "Videos")
public class VideosPlugin extends Plugin {

    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("video/*")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject answer = new JSObject();
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.resolve(answer);
            return;
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException e) {
            // Some apps only lend a file until this one closes. Then it has to be chosen again.
        }
        answer.put("uri", uri.toString());
        String[] columns = { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        try (Cursor cursor = getContext().getContentResolver().query(uri, columns, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                answer.put("name", cursor.getString(0));
                if (!cursor.isNull(1)) answer.put("size", cursor.getLong(1));
            }
        } catch (RuntimeException e) {
            // The name and size are only nice to have.
        }
        call.resolve(answer);
    }

    @PluginMethod
    public void check(PluginCall call) {
        JSObject answer = new JSObject();
        try (AssetFileDescriptor file = getContext().getContentResolver()
                .openAssetFileDescriptor(Uri.parse(call.getString("uri", "")), "r")) {
            answer.put("there", file != null);
            if (file != null && file.getLength() != AssetFileDescriptor.UNKNOWN_LENGTH) {
                answer.put("size", file.getLength());
            }
        } catch (Exception e) {
            answer.put("there", false);
        }
        call.resolve(answer);
    }

    /** Reads a part of a video. The web view's own way to a file can't stop before its end. */
    @PluginMethod
    public void read(PluginCall call) {
        Uri uri = Uri.parse(call.getString("uri", ""));
        // Not call.getLong, which misses numbers that are small enough for an int.
        long start = call.getData().optLong("start");
        byte[] part = new byte[call.getInt("length", 0)];
        try (InputStream file = getContext().getContentResolver().openInputStream(uri)) {
            if (file == null) throw new IOException("No file");
            for (long left = start; left > 0; ) {
                long skipped = file.skip(left);
                if (skipped <= 0) throw new EOFException();
                left -= skipped;
            }
            new DataInputStream(file).readFully(part);
        } catch (IOException | RuntimeException e) {
            call.reject("The video can't be read", e);
            return;
        }
        JSObject answer = new JSObject();
        answer.put("data", Base64.encodeToString(part, Base64.NO_WRAP));
        call.resolve(answer);
    }

    @PluginMethod
    public void sideways(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getBridge().executeOnMainThread(() -> {
            getActivity().setRequestedOrientation(
                on ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            );
            call.resolve();
        });
    }
}

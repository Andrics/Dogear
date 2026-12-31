package io.github.andrics.dogear;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;

/** Saves a file where the person chooses. It comes in parts, as the page can't hand over a big one. */
@CapacitorPlugin(name = "Files")
public class FilesPlugin extends Plugin {

    private Uri place;
    private OutputStream file;

    /** Asks for a place. The answer is empty when the person changes their mind. */
    @PluginMethod
    public void create(PluginCall call) {
        String name = call.getString("name", "");
        // Android adds a second ending when the type isn't the one it knows for the name's ending.
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(name.lastIndexOf('.') + 1));
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type == null ? "application/octet-stream" : type)
            .putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "created");
    }

    @ActivityCallback
    private void created(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject answer = new JSObject();
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() == Activity.RESULT_OK && uri != null) answer.put("uri", uri.toString());
        call.resolve(answer);
    }

    /** Adds a part to the file. The first part for a place opens it. */
    @PluginMethod
    public void write(PluginCall call) {
        Uri uri = Uri.parse(call.getString("uri", ""));
        try {
            if (!uri.equals(place)) {
                close();
                file = getContext().getContentResolver().openOutputStream(uri, "wt");
                if (file == null) throw new IOException("No file");
                place = uri;
            }
            file.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("The file couldn't be saved", e);
        }
    }

    @PluginMethod
    public void finish(PluginCall call) {
        try {
            close();
            call.resolve();
        } catch (IOException e) {
            call.reject("The file couldn't be saved", e);
        }
    }

    /** Takes away a file that isn't whole. */
    @PluginMethod
    public void discard(PluginCall call) {
        try {
            close();
        } catch (IOException e) {
            // It goes away anyway.
        }
        try {
            DocumentsContract.deleteDocument(getContext().getContentResolver(), Uri.parse(call.getString("uri", "")));
        } catch (Exception e) {
            // Not every place lets a file be deleted.
        }
        call.resolve();
    }

    private void close() throws IOException {
        OutputStream open = file;
        file = null;
        place = null;
        if (open != null) open.close();
    }
}

package io.github.andrics.dogear;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps the person's DeepL key, encrypted with a key that never leaves Android's own key store.
 * The page can hand over a key, have it removed and ask for translations, but can never get it
 * back. Problems are answered with one word, so no error text can carry the key.
 */
@CapacitorPlugin(name = "DeepL")
public class DeepLPlugin extends Plugin {

    private static final String STORE = "AndroidKeyStore";
    private static final String NAME = "deepl";
    private static final String CIPHER = "AES/GCM/NoPadding";

    private final ExecutorService background = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        background.shutdown();
    }

    @PluginMethod
    public void saved(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("saved", readKey() != null);
        call.resolve(answer);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        preferences().edit().clear().commit();
        call.resolve();
    }

    @PluginMethod
    public void save(PluginCall call) {
        String key = call.getString("key", "").trim();
        background.execute(() -> {
            if (!looksLikeKey(key)) {
                call.resolve(problem("key"));
                return;
            }
            try {
                writeKey(key);
            } catch (GeneralSecurityException | IOException | RuntimeException e) {
                call.resolve(problem("storage"));
                return;
            }
            // Read back, so that a device that can't keep it is found out now.
            String kept = readKey();
            JSObject answer = kept == null ? problem("storage") : ask(kept, "Hola", "ES", "EN-US");
            String wrong = answer.getString("problem", "");
            if ("key".equals(wrong) || "storage".equals(wrong)) preferences().edit().clear().commit();
            call.resolve(answer);
        });
    }

    @PluginMethod
    public void translate(PluginCall call) {
        String text = call.getString("text", "");
        String from = call.getString("from", "");
        String to = call.getString("to", "");
        background.execute(() -> {
            String key = readKey();
            call.resolve(key == null ? problem("key") : ask(key, text, from, to));
        });
    }

    private static JSObject problem(String what) {
        JSObject answer = new JSObject();
        answer.put("problem", what);
        return answer;
    }

    private static boolean looksLikeKey(String key) {
        return key.matches("[A-Za-z0-9_-]{8,100}(:fx)?");
    }

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(NAME, Context.MODE_PRIVATE);
    }

    private void writeKey(String key) throws GeneralSecurityException, IOException {
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(
            new KeyGenParameterSpec.Builder(NAME, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, generator.generateKey());
        byte[] sealed = cipher.doFinal(key.getBytes(StandardCharsets.UTF_8));
        boolean written = preferences()
            .edit()
            .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
            .putString("sealed", Base64.encodeToString(sealed, Base64.NO_WRAP))
            .commit();
        if (!written) throw new IOException();
    }

    private String readKey() {
        String iv = preferences().getString("iv", null);
        String sealed = preferences().getString("sealed", null);
        if (iv == null || sealed == null) return null;
        try {
            KeyStore store = KeyStore.getInstance(STORE);
            store.load(null);
            SecretKey secret = (SecretKey) store.getKey(NAME, null);
            if (secret == null) return null;
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, secret, new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            return new String(cipher.doFinal(Base64.decode(sealed, Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            return null;
        }
    }

    private static JSObject ask(String key, String text, String from, String to) {
        HttpsURLConnection connection = null;
        try {
            byte[] body = new JSONObject()
                .put("text", new JSONArray().put(text))
                .put("source_lang", from)
                .put("target_lang", to)
                .toString()
                .getBytes(StandardCharsets.UTF_8);
            // Keys of free accounts end in :fx, and only work at their own address.
            String host = key.endsWith(":fx") ? "api-free.deepl.com" : "api.deepl.com";
            connection = (HttpsURLConnection) new URL("https://" + host + "/v2/translate").openConnection();
            // The key must never follow a redirect to another address.
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(15000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Authorization", "DeepL-Auth-Key " + key);
            connection.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body);
            }
            switch (connection.getResponseCode()) {
                case 200:
                    break;
                case 400:
                    return problem("language");
                case 403:
                    return problem("key");
                case 429:
                case 529:
                    return problem("busy");
                case 456:
                    return problem("limit");
                default:
                    return problem("unreachable");
            }
            try (InputStream in = connection.getInputStream()) {
                JSObject answer = new JSObject();
                answer.put(
                    "text",
                    new JSONObject(readAll(in)).getJSONArray("translations").getJSONObject(0).getString("text")
                );
                return answer;
            }
        } catch (IOException | JSONException | RuntimeException e) {
            return problem("unreachable");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        byte[] part = new byte[8192];
        for (int n = in.read(part); n != -1; n = in.read(part)) all.write(part, 0, n);
        return new String(all.toByteArray(), StandardCharsets.UTF_8);
    }
}

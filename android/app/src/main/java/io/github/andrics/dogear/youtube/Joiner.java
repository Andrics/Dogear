package io.github.andrics.dogear.youtube;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import java.io.File;
import java.io.FileDescriptor;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;

/** Puts a video and its sound into one file, without changing either. */
final class Joiner {

    private static final int LARGEST = 16 << 20;

    private Joiner() {}

    static void join(List<File> parts, boolean webm, FileDescriptor target, BooleanSupplier cancelled)
        throws IOException {
        int type = webm
            ? MediaMuxer.OutputFormat.MUXER_OUTPUT_WEBM
            : MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4;
        MediaMuxer muxer = new MediaMuxer(target, type);
        List<MediaExtractor> sources = new ArrayList<>();
        try {
            int[] tracks = new int[parts.size()];
            int largest = 1 << 20;
            for (File part : parts) {
                MediaExtractor source = new MediaExtractor();
                sources.add(source);
                source.setDataSource(part.getPath());
                if (source.getTrackCount() == 0) throw new IOException("Nothing in it");
                source.selectTrack(0);
                MediaFormat format = source.getTrackFormat(0);
                if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                    largest = Math.max(largest, format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
                }
                tracks[sources.size() - 1] = muxer.addTrack(format);
            }
            muxer.start();
            copy(sources, tracks, muxer, ByteBuffer.allocateDirect(Math.min(largest, LARGEST)), cancelled);
            muxer.stop();
        } catch (IllegalStateException | IllegalArgumentException e) {
            throw new IOException("The parts can't be put together", e);
        } finally {
            for (MediaExtractor source : sources) source.release();
            muxer.release();
        }
    }

    private static void copy(
        List<MediaExtractor> sources,
        int[] tracks,
        MediaMuxer muxer,
        ByteBuffer buffer,
        BooleanSupplier cancelled
    ) throws IOException {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        while (true) {
            if (cancelled.getAsBoolean()) throw new Pieces.CancelledException();
            // Whichever is behind goes next, so that the two lie side by side in the file.
            int next = -1;
            for (int i = 0; i < tracks.length; i++) {
                long time = sources.get(i).getSampleTime();
                if (time >= 0 && (next < 0 || time < sources.get(next).getSampleTime())) next = i;
            }
            if (next < 0) return;
            MediaExtractor source = sources.get(next);
            int size = source.readSampleData(buffer, 0);
            if (size < 0) return;
            boolean key = (source.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0;
            info.set(0, size, source.getSampleTime(), key ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0);
            muxer.writeSampleData(tracks[next], buffer, info);
            source.advance();
        }
    }
}

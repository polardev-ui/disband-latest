import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    // Reads app/google-services.json and generates the Firebase config the
    // SDK initialises from. Without it FirebaseApp.getApps() is empty, so
    // PushRegistrar bails and the device never registers for push at all.
    alias(libs.plugins.google.services)
}

// Loaded from android/keystore.properties (git-ignored). Absent on fresh
// clones / CI without secrets, in which case the release build stays unsigned.
val keystoreProperties = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "com.wsgpolar.disband"
    compileSdk = 36

    // ChatTimeline logs a failed refresh through android.util.Log, which is a
    // stub in plain JVM unit tests. Without this the negative-path test fails
    // with "not mocked" instead of exercising the error state.
    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    defaultConfig {
        applicationId = "com.wsgpolar.disband"
        minSdk = 26
        targetSdk = 36
        versionCode = 30
        versionName = "1.26.0"

        vectorDrawables { useSupportLibrary = true }

        // Optional Firebase overrides for push notifications. When unset at
        // build time, push registration degrades gracefully to "no FCM".
        buildConfigField("String", "FIREBASE_API_KEY", "\"${localProperty("FIREBASE_API_KEY") ?: ""}\"")
        buildConfigField("String", "FIREBASE_APP_ID", "\"${localProperty("FIREBASE_APP_ID") ?: ""}\"")
        buildConfigField("String", "FIREBASE_PROJECT_ID", "\"${localProperty("FIREBASE_PROJECT_ID") ?: ""}\"")
        buildConfigField("String", "FIREBASE_GCM_SENDER_ID", "\"${localProperty("FIREBASE_GCM_SENDER_ID") ?: ""}\"")
    }

    signingConfigs {
        create("release") {
            val storePath = keystoreProperties["storeFile"] as String?
            if (!storePath.isNullOrBlank()) {
                storeFile = rootProject.file(storePath)
                storePassword = keystoreProperties["storePassword"] as String?
                keyAlias = keystoreProperties["keyAlias"] as String?
                keyPassword = keystoreProperties["keyPassword"] as String?
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            isDebuggable = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (keystoreProperties["storeFile"] != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    // A library still pulls in androidx.fragment 1.1.0, which Play flags as
    // outdated on every release. Lift it to a current version.
    constraints {
        implementation("androidx.fragment:fragment:1.8.5") {
            because("Play Console reports fragment 1.1.0 as outdated")
        }
    }
    testImplementation("junit:junit:4.13.2")
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.androidx.security.crypto)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material)
    implementation(libs.androidx.compose.material.icons.extended)
    debugImplementation(libs.androidx.compose.ui.tooling)

    implementation(libs.coil.compose)
    implementation(libs.coil.gif)
    implementation(libs.coil.video)

    implementation(libs.supabase.kt)
    implementation(libs.supabase.postgrest)
    implementation(libs.supabase.auth)
    implementation(libs.supabase.realtime)
    implementation(libs.ktor.client.okhttp)
    implementation(libs.ktor.client.content.negotiation)
    implementation(libs.ktor.serialization.kotlinx.json)

    implementation(libs.webrtc.sdk)

    implementation(libs.firebase.messaging)

    // Google Play's external content links: the information screen before
    // the Stripe checkout opens, and the token each purchase is reported with.
    implementation(libs.play.billing)

    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

fun localProperty(name: String): String? {
    val f = rootProject.file("local.properties")
    if (!f.exists()) return null
    val prefix = "$name="
    return f.readLines().firstOrNull { it.trimStart().startsWith(prefix) }
        ?.substringAfter('=')
        ?.trim()
}
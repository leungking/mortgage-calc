<?php

use Flarum\Database\Migration;
use Illuminate\Database\Schema\Blueprint;

/** 1.4.0: repayment reminder dedupe log (one row per sent reminder). */
return Migration::createTable('hooey_mortgage_reminder_logs', function (Blueprint $table) {
    $table->increments('id');
    $table->integer('plan_id')->unsigned();
    $table->integer('user_id')->unsigned();
    $table->date('repay_date');
    $table->integer('period_n')->unsigned()->default(0);
    $table->integer('threshold_days')->unsigned()->default(0);
    $table->timestamps();
    $table->unique(['plan_id', 'repay_date', 'threshold_days'], 'hooey_mortgage_reminder_unique');
    $table->index(['user_id', 'repay_date']);
    $table->foreign('plan_id')->references('id')->on('hooey_mortgage_plans')->onDelete('cascade');
    $table->foreign('user_id')->references('id')->on('users')->onDelete('cascade');
});
